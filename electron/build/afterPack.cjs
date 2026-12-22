// Runs on the unpacked app, before electron-builder signs it and wraps it into
// an AppImage, a dmg or an installer.

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

/** Puts linux-launcher.sh in the executable's place — see that file for why. */
function installLinuxLauncher(appOutDir, executableName) {
  const executable = path.join(appOutDir, executableName);
  const binary = `${executableName}.bin`;
  fs.renameSync(executable, path.join(appOutDir, binary));
  const script = fs
    .readFileSync(path.join(__dirname, "linux-launcher.sh"), "utf8")
    // A checkout made on Windows has CRLF, and "#!/bin/sh\r" is not a program.
    .replace(/\r\n/g, "\n")
    .replaceAll("@BINARY@", binary);
  fs.writeFileSync(executable, script, { mode: 0o755 });
}

/**
 * Signs a build that has no certificate with an "ad-hoc" signature.
 *
 * It proves nothing about who made the app, and macOS still makes the person
 * allow it once in Privacy & Security. What it fixes is the build being
 * *invalid*: electron-builder changes Electron's own bundle and leaves its
 * signature broken, and to macOS a broken signature on a downloaded app reads
 * as "Go Live is damaged and can't be opened", which has no way around it.
 *
 * It is not a substitute for the certificate. An ad-hoc signature is a new
 * identity on every version, so macOS forgets the microphone, camera and screen
 * permissions at each update, and the app cannot update itself.
 */
function signMacAdHoc(appOutDir, productFilename) {
  const bundle = path.join(appOutDir, `${productFilename}.app`);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", bundle], { stdio: "inherit" });
  execFileSync("codesign", ["--verify", "--deep", "--strict", bundle], { stdio: "inherit" });
}

exports.default = async function afterPack(context) {
  const { appOutDir, electronPlatformName, packager } = context;
  if (electronPlatformName === "linux") {
    installLinuxLauncher(appOutDir, packager.executableName);
    return;
  }
  if (electronPlatformName !== "darwin") return;
  // The two halves of the universal build, which are merged afterwards (this
  // runs again on the result). Signed separately they would not match.
  if (/-temp$/.test(appOutDir)) return;
  // With a certificate, electron-builder signs it properly right after this.
  if (process.env.CSC_KEYCHAIN || process.env.CSC_LINK || process.env.CSC_NAME) return;
  signMacAdHoc(appOutDir, packager.appInfo.productFilename);
};

exports.installLinuxLauncher = installLinuxLauncher;
