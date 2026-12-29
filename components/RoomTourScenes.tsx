import type { CSSProperties, ReactNode } from "react";

// As ceninhas do tutorial da sala (ver RoomTour): uma por passo, mostrando o
// recurso acontecendo em vez de só descrevê-lo. SVG chapado, na paleta do
// balão, e o movimento é todo CSS (RoomTour.css, só transform e opacity).
//
// O desenho parado já é a cena completa: com "reduzir movimento" ligado as
// animações somem e o que fica aqui continua fazendo sentido.

const W = "#ffffff";
const SOFT = "#93c5fd";
const MID = "#3b82f6";
const DEEP = "#1e3a8a";
const GREEN = "#34d399";
const RED = "#f87171";
const YELLOW = "#fbbf24";
const PINK = "#f9a8d4";

/** Atraso da animação, em segundos. */
const d = (delay: number, extra?: CSSProperties): CSSProperties => ({ animationDelay: `${delay}s`, ...extra });

const line = { fill: "none", strokeLinecap: "round", strokeLinejoin: "round" } as const;

function Face({ x, y, r = 11, color = W, className, delay = 0 }: { x: number; y: number; r?: number; color?: string; className?: string; delay?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${r / 11})`}>
      <g className={className} style={d(delay)}>
        <circle r="11" fill={color} />
        <g className="rt-blink" style={d(delay)}>
          <circle cx="-3.6" cy="-1.5" r="1.6" fill={DEEP} />
          <circle cx="3.6" cy="-1.5" r="1.6" fill={DEEP} />
        </g>
        <path d="M-3.6 3.2 Q0 6.6 3.6 3.2" stroke={DEEP} strokeWidth="1.7" {...line} />
      </g>
    </g>
  );
}

function Cursor({ x, y, className }: { x: number; y: number; className?: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className={className}>
        <path d="M0 0 L0 15 L4 11.4 L6.8 17.6 L9.8 16.2 L7 10.2 L12.2 10 Z" fill={W} stroke={DEEP} strokeWidth="1.5" strokeLinejoin="round" />
      </g>
    </g>
  );
}

function Monitor({ x, y, w, h, children }: { x: number; y: number; w: number; h: number; children?: ReactNode }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d={`M${w / 2 - 9} ${h + 8} H${w / 2 + 9} M${w / 2} ${h} V${h + 8}`} stroke={SOFT} strokeWidth="3" {...line} />
      <rect width={w} height={h} rx="6" fill={DEEP} stroke={W} strokeWidth="2.5" />
      {children}
    </g>
  );
}

function MicGlyph({ color = W }: { color?: string }) {
  return (
    <g stroke={color} strokeWidth="3" {...line}>
      <rect x="-5" y="-16" width="10" height="19" rx="5" fill={color} />
      <path d="M-10 -3 a10 10 0 0 0 20 0 M0 7 V13" />
    </g>
  );
}

const HEADPHONES = "M-16 6 V0 a16 16 0 0 1 32 0 V6";

function Confetti() {
  const colors = [YELLOW, GREEN, PINK, W, SOFT];
  return (
    <>
      {[24, 52, 78, 104, 184, 210, 238, 264].map((x, i) => (
        <rect
          key={x}
          x={x}
          y={16 + ((i * 29) % 62)}
          width={i % 2 ? 5 : 8}
          height="5"
          rx="1.5"
          fill={colors[i % colors.length]}
          className="rt-confetti"
          style={d(-i * 0.37)}
        />
      ))}
    </>
  );
}

const SCENES: Record<string, () => ReactNode> = {
  welcome: () => (
    <>
      <Monitor x={98} y={16} w={92} h={58}>
        <path d="M38 18 L60 29 L38 40 Z" fill={W} className="rt-pop" style={d(0.45)} />
        <circle cx="12" cy="12" r="3.5" fill={RED} className="rt-dot" />
      </Monitor>
      <Face x={62} y={62} r={15} color={YELLOW} className="rt-drop" delay={0.3} />
      <Face x={226} y={62} r={15} color={GREEN} className="rt-drop" delay={0.5} />
      <Face x={28} y={74} color={PINK} className="rt-drop" delay={0.7} />
      <Face x={260} y={74} color={SOFT} className="rt-drop" delay={0.85} />
    </>
  ),
  mic: () => (
    <>
      <circle cx="144" cy="52" r="29" fill={MID} />
      <g transform="translate(144 53)">
        <MicGlyph />
        <path d="M-17 -18 L17 16" stroke={RED} strokeWidth="4" strokeDasharray="50" className="rt-slash" {...line} />
      </g>
      <g className="rt-quiet">
        {[30, 44, 58, 72, 86, 202, 216, 230, 244, 258].map((x, i) => {
          const h = [18, 34, 50, 30, 42, 42, 30, 50, 34, 18][i];
          return <rect key={x} x={x - 3} y={52 - h / 2} width="6" height={h} rx="3" fill={SOFT} className="rt-bar" style={d(-i * 0.23)} />;
        })}
      </g>
    </>
  ),
  screen: () => (
    <>
      <Monitor x={24} y={20} w={88} h={56}>
        <rect x="10" y="10" width="68" height="36" rx="4" fill={GREEN} />
        <path d="M18 20 H44 M18 28 H58 M18 36 H36" stroke={W} strokeWidth="3" {...line} />
      </Monitor>
      <Monitor x={186} y={24} w={70} h={44}>
        <g className="rt-receive">
          <rect x="7" y="7" width="56" height="30" rx="3" fill={GREEN} />
          <path d="M14 15 H34 M14 22 H46 M14 29 H28" stroke={W} strokeWidth="2.5" {...line} />
        </g>
      </Monitor>
      <path d="M122 48 H176" stroke={SOFT} strokeWidth="3" strokeDasharray="1 8" {...line} />
      <g className="rt-send">
        <rect x="114" y="37" width="32" height="22" rx="4" fill={GREEN} stroke={W} strokeWidth="2" />
      </g>
      <Face x={204} y={88} r={9} color={YELLOW} className="rt-hop" />
      <Face x={238} y={88} r={9} color={PINK} className="rt-hop" delay={0.25} />
    </>
  ),
  camera: () => (
    <>
      <path d="M92 28 V16 H106 M182 16 H196 V28 M196 76 V88 H182 M106 88 H92 V76" stroke={W} strokeWidth="3.5" {...line} />
      <Face x={144} y={54} r={26} color={YELLOW} className="rt-peek" />
      <circle cx="108" cy="29" r="4" fill={RED} className="rt-dot" />
    </>
  ),
  extras: () => (
    <>
      <rect x="112" y="-14" width="64" height="112" rx="10" fill={DEEP} stroke={W} strokeWidth="2.5" />
      <g className="rt-drawer">
        <path d="M113.5 48 a8 8 0 0 1 8 -8 h45 a8 8 0 0 1 8 8 V88 a8 8 0 0 1 -8 8.5 h-45 a8 8 0 0 1 -8 -8.5 Z" fill={W} />
        <path d="M136 46 H152" stroke={SOFT} strokeWidth="3" {...line} />
        {[GREEN, YELLOW, PINK, MID, RED, SOFT].map((c, i) => (
          <rect key={c} x={120 + (i % 3) * 17} y={54 + Math.floor(i / 3) * 18} width="13" height="13" rx="4" fill={c} />
        ))}
      </g>
      <g className="rt-swipe">
        <circle cx="200" cy="66" r="9" fill={W} />
        <path d="M200 48 V30 M193 37 L200 30 L207 37" stroke={W} strokeWidth="3" {...line} />
      </g>
    </>
  ),
  video: () => (
    <>
      <rect x="76" y="8" width="136" height="68" rx="8" fill={DEEP} stroke={W} strokeWidth="2.5" />
      <path d="M136 26 L158 38 L136 50 Z" fill={W} className="rt-beat" />
      <path d="M90 64 H198" stroke={MID} strokeWidth="4" {...line} />
      <path d="M90 64 H198" stroke={RED} strokeWidth="4" strokeDasharray="108" className="rt-progress" {...line} />
      <Face x={98} y={91} r={12} color={GREEN} className="rt-hop" />
      <Face x={144} y={93} r={12} color={YELLOW} className="rt-hop" delay={0.2} />
      <Face x={190} y={91} r={12} color={PINK} className="rt-hop" delay={0.4} />
    </>
  ),
  chat: () => (
    <>
      <Face x={50} y={34} color={YELLOW} />
      <g className="rt-msg-l" style={d(0.25)}>
        <rect x="70" y="18" width="98" height="30" rx="12" fill={W} />
        <path d="M84 29 H150 M84 37 H124" stroke={SOFT} strokeWidth="4" {...line} />
      </g>
      <Face x={238} y={76} color={GREEN} />
      <g className="rt-msg-r" style={d(0.75)}>
        <rect x="156" y="60" width="62" height="30" rx="12" fill={GREEN} />
        {[173, 187, 201].map((x, i) => (
          <circle key={x} cx={x} cy="75" r="4" fill={W} className="rt-typing" style={d(i * 0.16)} />
        ))}
      </g>
      <g className="rt-pop" style={d(1.15)}>
        <path d="M168 52 C160 46 158 40 163 38 C166 37 168 40 168 41 C168 40 170 37 173 38 C178 40 176 46 168 52 Z" fill={RED} />
      </g>
    </>
  ),
  invite: () => (
    <>
      <rect x="28" y="18" width="172" height="32" rx="11" fill={DEEP} stroke={W} strokeWidth="2.5" />
      <path d="M46 34 H122" stroke={SOFT} strokeWidth="4" {...line} />
      <g className="rt-press">
        <rect x="146" y="23" width="49" height="22" rx="7" fill={W} />
        <path d="M163 34 L169 39.5 L179 28.5" stroke={MID} strokeWidth="3.5" strokeDasharray="28" className="rt-check-loop" {...line} />
      </g>
      <Cursor x={178} y={40} className="rt-click" />
      <Face x={52} y={78} color={YELLOW} />
      <Face x={82} y={78} color={GREEN} className="rt-arrive" delay={0} />
      <Face x={112} y={78} color={PINK} className="rt-arrive" delay={0.18} />
      <Face x={142} y={78} color={SOFT} className="rt-arrive" delay={0.36} />
    </>
  ),
  finish: () => (
    <>
      <Confetti />
      <circle cx="144" cy="52" r="29" fill={GREEN} className="rt-pop" />
      <path d="M130 53 L140 63 L159 42" stroke={W} strokeWidth="6" strokeDasharray="46" className="rt-check" {...line} />
    </>
  ),
  deafen: () => (
    <>
      <g transform="translate(144 52)">
        <g className="rt-beat">
          <path d={HEADPHONES} stroke={W} strokeWidth="4" {...line} />
          <rect x="-21" y="3" width="10" height="17" rx="5" fill={W} />
          <rect x="11" y="3" width="10" height="17" rx="5" fill={W} />
        </g>
        <path d="M-24 -20 L24 24" stroke={RED} strokeWidth="4" strokeDasharray="66" className="rt-slash" {...line} />
      </g>
      <g className="rt-quiet-fade" stroke={SOFT} strokeWidth="4" {...line}>
        <path d="M104 40 Q96 52 104 64" className="rt-typing" />
        <path d="M88 32 Q76 52 88 72" className="rt-typing" style={d(0.15)} />
        <path d="M184 40 Q192 52 184 64" className="rt-typing" />
        <path d="M200 32 Q212 52 200 72" className="rt-typing" style={d(0.15)} />
      </g>
    </>
  ),
  music: () => (
    <>
      <circle cx="120" cy="54" r="36" fill={DEEP} />
      <g className="rt-spin">
        <circle cx="120" cy="54" r="27" stroke={MID} strokeWidth="2" strokeDasharray="60 25" fill="none" />
        <circle cx="120" cy="54" r="20" stroke={MID} strokeWidth="2" strokeDasharray="40 22" fill="none" />
        <circle cx="120" cy="54" r="12" fill={YELLOW} />
        <circle cx="126" cy="50" r="2" fill={DEEP} />
      </g>
      <circle cx="120" cy="54" r="3" fill={W} />
      <path d="M172 14 V40 L146 58" stroke={W} strokeWidth="4" {...line} />
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(${194 + i * 24} ${66 - i * 14})`}>
          <g className="rt-note" style={d(-i * 0.8)}>
            <ellipse cx="0" cy="8" rx="5" ry="4" fill={i === 1 ? YELLOW : W} />
            <path d="M4 8 V-8 L12 -5" stroke={i === 1 ? YELLOW : W} strokeWidth="3" {...line} />
          </g>
        </g>
      ))}
    </>
  ),
  tools: () => (
    <>
      <rect x="30" y="14" width="124" height="74" rx="8" fill={W} />
      <path d="M46 66 C58 24 76 26 80 48 S104 76 134 34" stroke={MID} strokeWidth="5" strokeDasharray="150" className="rt-write" {...line} />
      <g transform="translate(134 34)">
        <g className="rt-hop">
          <path d="M0 0 L4 -10 L20 -26 L27 -19 L11 -3 Z" fill={YELLOW} stroke={DEEP} strokeWidth="2" strokeLinejoin="round" />
        </g>
      </g>
      <path d="M176 86 H262" stroke={SOFT} strokeWidth="3" {...line} />
      {[34, 58, 22].map((h, i) => (
        <rect key={h} x={182 + i * 27} y={82 - h} width="20" height={h} rx="4" fill={[GREEN, YELLOW, PINK][i]} className="rt-grow" style={d(0.3 + i * 0.15)} />
      ))}
    </>
  ),
  raiseHand: () => (
    <>
      <Face x={88} y={70} r={18} color={SOFT} />
      <Face x={200} y={70} r={18} color={SOFT} />
      <g className="rt-raise">
        <path d="M168 66 V34" stroke={YELLOW} strokeWidth="9" {...line} />
        <path d="M162 28 V17 M168 27 V13 M174 28 V17" stroke={YELLOW} strokeWidth="5" {...line} />
        <circle cx="168" cy="29" r="8" fill={YELLOW} />
      </g>
      <Face x={144} y={68} r={22} color={YELLOW} />
    </>
  ),
  record: () => (
    <>
      <rect x="28" y="34" width="232" height="36" rx="10" fill={DEEP} />
      <circle cx="48" cy="52" r="8" fill={RED} className="rt-dot" />
      <g className="rt-reveal">
        {Array.from({ length: 22 }, (_, i) => {
          const h = 6 + ((i * 7) % 19);
          return <rect key={i} x={68 + i * 8.3} y={52 - h / 2} width="4" height={h} rx="2" fill={W} />;
        })}
      </g>
    </>
  ),
  people: () => (
    <>
      {[YELLOW, GREEN, PINK].map((c, i) => (
        <g key={c} transform={`translate(${68 + i * 76} 46)`}>
          <circle r="27" fill="none" stroke={GREEN} strokeWidth="4" className="rt-speak" style={d(i * 0.9)} />
          <Face x={0} y={0} r={20} color={c} />
          <path d="M-16 42 H16" stroke={SOFT} strokeWidth="5" {...line} />
        </g>
      ))}
    </>
  ),
  roomTheme: () => (
    <>
      <rect x="62" y="12" width="164" height="62" rx="9" fill={DEEP} stroke={W} strokeWidth="2.5" />
      <rect x="62" y="12" width="164" height="62" rx="9" fill="#059669" stroke={W} strokeWidth="2.5" className="rt-swap" style={d(-1.5)} />
      <rect x="62" y="12" width="164" height="62" rx="9" fill="#be185d" stroke={W} strokeWidth="2.5" className="rt-swap" style={d(-3)} />
      <rect x="74" y="23" width="96" height="40" rx="5" fill={W} opacity="0.9" />
      <path d="M182 28 H212 M182 38 H204 M182 48 H212" stroke={W} strokeWidth="4" {...line} />
      {[DEEP, "#059669", "#be185d"].map((c, i) => (
        <circle key={c} cx={120 + i * 24} cy="90" r="7" fill={c} stroke={W} strokeWidth="2.5" />
      ))}
    </>
  ),
  manage: () => (
    <>
      <Face x={82} y={60} r={24} color={YELLOW} />
      <g className="rt-drop" style={d(0.35)}>
        <path d="M62 36 L58 14 L71 24 L82 8 L93 24 L106 14 L102 36 Z" fill={W} stroke={DEEP} strokeWidth="2.5" strokeLinejoin="round" />
      </g>
      {[24, 50, 76].map((y, i) => (
        <g key={y}>
          <path d={`M140 ${y} H${[190, 176, 186][i]}`} stroke={SOFT} strokeWidth="5" {...line} />
          <rect x="212" y={y - 9} width="34" height="18" rx="9" fill={i === 1 ? DEEP : GREEN} />
          <circle cx={i === 1 ? 221 : 237} cy={y} r="6.5" fill={W} className={i === 1 ? undefined : "rt-toggle"} style={d(0.5 + i * 0.3)} />
        </g>
      ))}
    </>
  ),
  more: () => (
    <>
      <rect x="34" y="38" width="40" height="28" rx="9" fill={W} />
      {[44, 54, 64].map((x, i) => (
        <circle key={x} cx={x} cy="52" r="3.5" fill={MID} className="rt-typing" style={d(i * 0.16)} />
      ))}
      <rect x="96" y="8" width="154" height="88" rx="10" fill={W} className="rt-unfold" />
      {[GREEN, YELLOW, PINK, MID].map((c, i) => (
        <g key={c} className="rt-msg-l" style={d(0.35 + i * 0.12)}>
          <rect x="110" y={18 + i * 18} width="13" height="13" rx="4" fill={c} />
          <path d={`M134 ${24.5 + i * 18} H${[222, 196, 212, 186][i]}`} stroke={SOFT} strokeWidth="5" {...line} />
        </g>
      ))}
    </>
  ),
  streamer: () => (
    <>
      <rect x="54" y="30" width="180" height="44" rx="11" fill={W} />
      <text x="144" y="60" textAnchor="middle" fontSize="23" fontWeight="800" letterSpacing="3" fill={DEEP}>
        SALA-42
      </text>
      <rect x="62" y="38" width="164" height="28" rx="6" fill={DEEP} className="rt-censor" />
      <circle cx="234" cy="30" r="9" fill={RED} stroke={W} strokeWidth="2.5" className="rt-beat" />
    </>
  ),
  transcript: () => (
    <>
      <Face x={56} y={52} r={22} color={YELLOW} />
      {[24, 42, 24].map((h, i) => (
        <rect key={i} x={90 + i * 11} y={52 - h / 2} width="6" height={h} rx="3" fill={SOFT} className="rt-bar" style={d(-i * 0.3)} />
      ))}
      <rect x="138" y="12" width="118" height="80" rx="9" fill={W} />
      {[28, 44, 60, 76].map((y, i) => (
        <path key={y} d={`M152 ${y} H${[242, 226, 238, 200][i]}`} stroke={i === 0 ? MID : SOFT} strokeWidth="5" strokeDasharray="92" className="rt-type" style={d(0.3 + i * 0.4)} {...line} />
      ))}
    </>
  ),
  translation: () => (
    <>
      <Face x={36} y={62} r={15} color={PINK} />
      <Face x={252} y={62} r={15} color={GREEN} />
      <rect x="60" y="22" width="72" height="34" rx="13" fill={W} className="rt-msg-l" style={d(0.15)} />
      <text x="96" y="45" textAnchor="middle" fontSize="16" fontWeight="800" fill={DEEP} className="rt-msg-l" style={d(0.15)}>
        Hello!
      </text>
      <path d="M132 74 H156 M149 67 L156 74 L149 81" stroke={YELLOW} strokeWidth="4" className="rt-nudge" {...line} />
      <rect x="158" y="22" width="72" height="34" rx="13" fill={GREEN} className="rt-msg-r" style={d(0.8)} />
      <text x="194" y="45" textAnchor="middle" fontSize="16" fontWeight="800" fill={DEEP} className="rt-msg-r" style={d(0.8)}>
        Olá!
      </text>
    </>
  ),
  shortcuts: () => (
    <>
      {[62, 122].map((x, i) => (
        <g key={x}>
          <rect x={x} y="32" width="48" height="48" rx="10" fill={DEEP} />
          <g className="rt-key" style={d(i * 0.14)}>
            <rect x={x} y="24" width="48" height="48" rx="10" fill={W} />
            {i === 0 ? (
              <path d="M76 52 L86 41 L96 52 M81 52 V58 H91 V52" stroke={MID} strokeWidth="3.5" {...line} />
            ) : (
              <g transform="translate(146 50) scale(.8)">
                <MicGlyph color={MID} />
              </g>
            )}
          </g>
        </g>
      ))}
      <rect x="192" y="40" width="48" height="24" rx="12" fill={GREEN} />
      <circle cx="228" cy="52" r="9" fill={W} className="rt-key-toggle" />
    </>
  ),
  noise: () => (
    <>
      <path d="M24 52 L32 30 L39 72 L46 24 L54 78 L61 34 L69 66 L76 28 L84 74 L91 40 L98 62 L106 32 L114 52" stroke={RED} strokeWidth="4" className="rt-shake" {...line} />
      <rect x="126" y="14" width="36" height="76" rx="12" fill={W} />
      <g transform="translate(144 53)">
        <MicGlyph color={MID} />
      </g>
      <path d="M174 52 Q186 26 198 52 T222 52 T246 52 T266 52" stroke={GREEN} strokeWidth="5" strokeDasharray="130" className="rt-write" {...line} />
    </>
  ),
  clips: () => (
    <>
      <rect x="26" y="58" width="236" height="30" rx="7" fill={DEEP} />
      {[34, 66, 98, 130, 162, 194, 226].map((x) => (
        <rect key={x} x={x} y="64" width="26" height="18" rx="3" fill={MID} />
      ))}
      <g className="rt-lift">
        <rect x="159" y="58" width="96" height="30" rx="7" fill={YELLOW} stroke={W} strokeWidth="2.5" />
        <path d="M201 66 L213 73 L201 80 Z" fill={DEEP} />
      </g>
    </>
  ),
  recordingMode: () => (
    <>
      <rect x="76" y="12" width="136" height="80" rx="9" fill={DEEP} stroke={W} strokeWidth="2.5" />
      <Face x={144} y={50} r={20} color={GREEN} />
      <circle cx="192" cy="74" r="12" fill={W} />
      <rect x="187" y="69" width="10" height="10" rx="2.5" fill={RED} className="rt-beat" />
      <circle cx="91" cy="27" r="4.5" fill={RED} className="rt-dot" />
      <Cursor x={196} y={78} className="rt-click" />
    </>
  ),
  multiScreen: () => (
    <>
      <g className="rt-fan-r">
        <Monitor x={164} y={28} w={76} h={46}>
          <rect x="8" y="8" width="60" height="30" rx="3" fill={YELLOW} />
        </Monitor>
      </g>
      <g className="rt-fan-l">
        <Monitor x={48} y={28} w={76} h={46}>
          <rect x="8" y="8" width="60" height="30" rx="3" fill={PINK} />
        </Monitor>
      </g>
      <Monitor x={98} y={14} w={92} h={60}>
        <rect x="9" y="9" width="74" height="42" rx="3" fill={GREEN} />
        <path d="M18 21 H52 M18 31 H66 M18 41 H42" stroke={W} strokeWidth="3" {...line} />
      </Monitor>
    </>
  ),
  theme: () => (
    <>
      <rect x="54" y="24" width="180" height="56" rx="28" fill={DEEP} stroke={W} strokeWidth="2.5" />
      <g transform="translate(206 52)">
        <path d="M6 -13 A14 14 0 1 0 13 6 A11 11 0 0 1 6 -13 Z" fill={SOFT} />
      </g>
      <g className="rt-sun">
        <circle cx="82" cy="52" r="22" fill={W} />
        <circle cx="82" cy="52" r="7" fill={YELLOW} />
        <path d="M82 37 V40 M82 64 V67 M67 52 H70 M94 52 H97 M71.4 41.4 L73.5 43.5 M90.5 60.5 L92.6 62.6 M71.4 62.6 L73.5 60.5 M90.5 43.5 L92.6 41.4" stroke={YELLOW} strokeWidth="3" {...line} />
      </g>
    </>
  ),
  leave: () => (
    <>
      <Face x={92} y={54} r={25} color={YELLOW} />
      <g className="rt-wave">
        <path d="M122 62 L136 40" stroke={YELLOW} strokeWidth="9" {...line} />
        <path d="M132 30 L130 20 M139 29 L141 18 M145 33 L151 25" stroke={YELLOW} strokeWidth="5" {...line} />
        <circle cx="138" cy="35" r="8" fill={YELLOW} />
      </g>
      <g className="rt-press">
        <rect x="178" y="34" width="60" height="40" rx="12" fill="#dc2626" />
        <path d="M192 58 q16 -14 32 0" stroke={W} strokeWidth="7" {...line} />
      </g>
      <Cursor x={214} y={60} className="rt-click" />
    </>
  ),
};

export function RoomTourScene({ id }: { id: string }) {
  const scene = SCENES[id];
  if (!scene) return null;
  return (
    <svg viewBox="0 0 288 104" className="rt-scene block w-full" aria-hidden="true">
      {scene()}
    </svg>
  );
}
