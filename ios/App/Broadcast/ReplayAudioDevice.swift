import AVFoundation
import CoreMedia
import WebRTC

// The sound of the shared screen: what ReplayKit hands this extension as
// `.audioApp` (the audio the phone's apps are playing — a video, a game),
// sent with the picture so viewers hear it, the way a computer's share sends
// its tab or system audio.
//
// WebRTC normally records from the microphone through its own audio device,
// which an upload extension has no business opening (and the person's voice
// already goes out from the app's own mic). So this is that audio device
// instead: WebRTC asks it to "record", and it hands over ReplayKit's samples.
// It never plays anything — this process only sends.
//
// Only built when the site asked for sound (BroadcastConfig.audio, the
// `ios-screen-audio` experiment); otherwise ScreenSession uses WebRTC's
// default factory, exactly as before.
//
// Threads: WebRTC calls the RTCAudioDevice members on its own thread;
// ReplayKit pushes samples on its threads; the samples go into WebRTC from one
// worker thread of this class (deliverRecordedData wants a single thread).
// Shared state is behind `condition`.
final class ReplayAudioDevice: NSObject, RTCAudioDevice {
    /// What WebRTC receives: 48 kHz mono 16-bit, in 10 ms pieces. Mono because
    /// viewers' Opus decodes mono unless both sides negotiate stereo, and the
    /// extension's memory is better spent on the picture.
    private static let sampleRate: Double = 48_000
    private static let chunkFrames = 480
    /// Past this much audio waiting (a stalled worker), the oldest is dropped:
    /// late sound is worse than a skip, and memory is tight here.
    private static let maxBacklogSeconds = 0.5

    private let condition = NSCondition()
    private var delegate: RTCAudioDeviceDelegate?
    private var recordingInitialized = false
    private var recording = false
    private var playoutInitialized = false
    private var playing = false
    private var inbox: [(samples: [Float], rate: Double)] = []
    private var inboxFrames = 0
    private var worker: Thread?

    // Worker thread only.
    private let outputFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: ReplayAudioDevice.sampleRate, channels: 1, interleaved: true)!
    private var converter: AVAudioConverter?
    private var converterRate: Double = 0
    private var pending: [Int16] = []
    private var sampleTime: Double = 0

    private func locked<T>(_ body: () -> T) -> T {
        condition.lock()
        defer { condition.unlock() }
        return body()
    }

    // MARK: - RTCAudioDevice

    var deviceInputSampleRate: Double { Self.sampleRate }
    var inputIOBufferDuration: TimeInterval { Double(Self.chunkFrames) / Self.sampleRate }
    var inputNumberOfChannels: Int { 1 }
    var inputLatency: TimeInterval { 0 }
    var deviceOutputSampleRate: Double { Self.sampleRate }
    var outputIOBufferDuration: TimeInterval { Double(Self.chunkFrames) / Self.sampleRate }
    var outputNumberOfChannels: Int { 1 }
    var outputLatency: TimeInterval { 0 }

    var isInitialized: Bool { locked { delegate != nil } }

    func initialize(with delegate: RTCAudioDeviceDelegate) -> Bool {
        locked { self.delegate = delegate }
        return true
    }

    func terminateDevice() -> Bool {
        _ = stopRecording()
        locked {
            delegate = nil
            recordingInitialized = false
            playoutInitialized = false
            playing = false
        }
        return true
    }

    // Playout: accepted and ignored — nothing is ever received to be played.
    var isPlayoutInitialized: Bool { locked { playoutInitialized } }
    var isPlaying: Bool { locked { playing } }
    func initializePlayout() -> Bool { locked { playoutInitialized = true }; return true }
    func startPlayout() -> Bool { locked { playing = true }; return true }
    func stopPlayout() -> Bool { locked { playing = false }; return true }

    var isRecordingInitialized: Bool { locked { recordingInitialized } }
    var isRecording: Bool { locked { recording } }

    func initializeRecording() -> Bool {
        locked { recordingInitialized = true }
        return true
    }

    func startRecording() -> Bool {
        condition.lock()
        defer { condition.unlock() }
        guard !recording else { return true }
        recording = true
        inbox = []
        inboxFrames = 0
        let thread = Thread { [weak self] in self?.run() }
        thread.name = "me.nemtudo.golive.broadcast.audio"
        thread.qualityOfService = .userInteractive
        worker = thread
        thread.start()
        return true
    }

    func stopRecording() -> Bool {
        condition.lock()
        recording = false
        worker = nil
        inbox = []
        inboxFrames = 0
        condition.broadcast()
        condition.unlock()
        return true
    }

    // MARK: - samples in (ReplayKit's thread)

    /// One `.audioApp` buffer from ReplayKit. Dropped unless WebRTC is
    /// recording, i.e. somebody is connected to receive it.
    func push(_ sampleBuffer: CMSampleBuffer) {
        guard locked({ recording }) else { return }
        guard let decoded = Self.monoSamples(from: sampleBuffer), !decoded.0.isEmpty else { return }
        let (samples, rate) = decoded
        condition.lock()
        defer { condition.unlock() }
        guard recording else { return }
        inbox.append((samples, rate))
        inboxFrames += samples.count
        while inboxFrames > Int(rate * Self.maxBacklogSeconds), inbox.count > 1 {
            inboxFrames -= inbox.removeFirst().samples.count
        }
        condition.signal()
    }

    // MARK: - samples out (worker thread)

    private func run() {
        while true {
            condition.lock()
            while inbox.isEmpty && recording && worker === Thread.current { condition.wait() }
            guard recording, worker === Thread.current, let delegate else {
                condition.unlock()
                return
            }
            let batch = inbox
            inbox = []
            inboxFrames = 0
            condition.unlock()
            for item in batch { deliver(item.samples, rate: item.rate, to: delegate) }
        }
    }

    private func deliver(_ samples: [Float], rate: Double, to delegate: RTCAudioDeviceDelegate) {
        if converter == nil || converterRate != rate {
            guard let input = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false) else { return }
            converter = AVAudioConverter(from: input, to: outputFormat)
            converterRate = rate
        }
        guard let converter,
              let input = AVAudioPCMBuffer(pcmFormat: converter.inputFormat, frameCapacity: AVAudioFrameCount(samples.count)),
              let channel = input.floatChannelData?[0] else { return }
        input.frameLength = AVAudioFrameCount(samples.count)
        samples.withUnsafeBufferPointer { channel.update(from: $0.baseAddress!, count: samples.count) }
        let capacity = AVAudioFrameCount(Double(samples.count) * Self.sampleRate / rate) + 64
        guard let output = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: capacity) else { return }
        var given = false
        var error: NSError?
        let status = converter.convert(to: output, error: &error) { _, inputStatus in
            if given {
                inputStatus.pointee = .noDataNow
                return nil
            }
            given = true
            inputStatus.pointee = .haveData
            return input
        }
        guard status != .error, let converted = output.int16ChannelData?[0] else { return }
        pending.append(contentsOf: UnsafeBufferPointer(start: converted, count: Int(output.frameLength)))

        var offset = 0
        pending.withUnsafeMutableBufferPointer { all in
            guard let base = all.baseAddress else { return }
            while all.count - offset >= Self.chunkFrames {
                var flags = AudioUnitRenderActionFlags()
                var timestamp = AudioTimeStamp()
                timestamp.mSampleTime = sampleTime
                timestamp.mFlags = .sampleTimeValid
                var list = AudioBufferList(
                    mNumberBuffers: 1,
                    mBuffers: AudioBuffer(
                        mNumberChannels: 1,
                        mDataByteSize: UInt32(Self.chunkFrames * MemoryLayout<Int16>.size),
                        mData: UnsafeMutableRawPointer(base + offset)
                    )
                )
                _ = delegate.deliverRecordedData(&flags, &timestamp, 1, UInt32(Self.chunkFrames), &list, nil, nil)
                sampleTime += Double(Self.chunkFrames)
                offset += Self.chunkFrames
            }
        }
        if offset > 0 { pending.removeFirst(offset) }
    }

    // MARK: - decoding ReplayKit's buffers

    /// The buffer as mono floats at its own rate. ReplayKit's app audio has
    /// come as 16-bit big-endian interleaved stereo at 44.1 kHz, but nothing
    /// promises that, so any linear PCM it describes is read: 16/32-bit
    /// integer or 32-bit float, either byte order, interleaved or not.
    private static func monoSamples(from sampleBuffer: CMSampleBuffer) -> ([Float], Double)? {
        guard let format = CMSampleBufferGetFormatDescription(sampleBuffer),
              let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee,
              asbd.mFormatID == kAudioFormatLinearPCM, asbd.mSampleRate > 0 else { return nil }
        let frames = CMSampleBufferGetNumSamples(sampleBuffer)
        guard frames > 0 else { return nil }
        let isFloat = asbd.mFormatFlags & kAudioFormatFlagIsFloat != 0
        let bigEndian = asbd.mFormatFlags & kAudioFormatFlagIsBigEndian != 0
        let nonInterleaved = asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved != 0
        let bits = Int(asbd.mBitsPerChannel)
        let channels = max(1, Int(asbd.mChannelsPerFrame))
        guard (isFloat && bits == 32) || (!isFloat && (bits == 16 || bits == 32)) else { return nil }
        let bytes = bits / 8

        var sizeNeeded = 0
        guard CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
            sampleBuffer, bufferListSizeNeededOut: &sizeNeeded, bufferListOut: nil, bufferListSize: 0,
            blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, blockBufferOut: nil
        ) == noErr, sizeNeeded > 0 else { return nil }
        let memory = UnsafeMutableRawPointer.allocate(byteCount: sizeNeeded, alignment: MemoryLayout<AudioBufferList>.alignment)
        defer { memory.deallocate() }
        let listPointer = memory.bindMemory(to: AudioBufferList.self, capacity: 1)
        var block: CMBlockBuffer?
        guard CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
            sampleBuffer, bufferListSizeNeededOut: nil, bufferListOut: listPointer, bufferListSize: sizeNeeded,
            blockBufferAllocator: nil, blockBufferMemoryAllocator: nil,
            flags: kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment, blockBufferOut: &block
        ) == noErr else { return nil }
        let buffers = UnsafeMutableAudioBufferListPointer(listPointer)

        func sample(_ base: UnsafeMutableRawPointer, _ index: Int) -> Float {
            if isFloat {
                var raw = base.loadUnaligned(fromByteOffset: index * 4, as: UInt32.self)
                if bigEndian { raw = raw.byteSwapped }
                return Float(bitPattern: raw)
            }
            if bits == 16 {
                var raw = base.loadUnaligned(fromByteOffset: index * 2, as: UInt16.self)
                if bigEndian { raw = raw.byteSwapped }
                return Float(Int16(bitPattern: raw)) / 32_768
            }
            var raw = base.loadUnaligned(fromByteOffset: index * 4, as: UInt32.self)
            if bigEndian { raw = raw.byteSwapped }
            return Float(Int32(bitPattern: raw)) / 2_147_483_648
        }

        var out = [Float](repeating: 0, count: frames)
        if nonInterleaved {
            let used = min(channels, buffers.count)
            guard used > 0 else { return nil }
            for c in 0..<used {
                guard let data = buffers[c].mData else { return nil }
                let count = min(frames, Int(buffers[c].mDataByteSize) / bytes)
                for i in 0..<count { out[i] += sample(data, i) }
            }
            if used > 1 { for i in 0..<frames { out[i] /= Float(used) } }
        } else {
            guard let data = buffers.first?.mData else { return nil }
            let count = min(frames, Int(buffers[0].mDataByteSize) / (bytes * channels))
            for i in 0..<count {
                var sum: Float = 0
                for c in 0..<channels { sum += sample(data, i * channels + c) }
                out[i] = sum / Float(channels)
            }
        }
        return (out, asbd.mSampleRate)
    }
}
