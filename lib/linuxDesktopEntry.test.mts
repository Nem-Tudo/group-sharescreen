// node --import ./lib/ts-resolve.mjs --experimental-strip-types lib/linuxDesktopEntry.test.mts
//
// The .desktop file the app writes for itself on Linux. A path escaped wrong is
// a menu entry, a login link and an autostart that open nothing.
import assert from "node:assert/strict";
import { desktopExecArgument, isAutostartEnabled } from "../electron/linuxDesktopEntry";

assert.equal(desktopExecArgument("/home/ana/Go-Live-1.1.17.AppImage"), '"/home/ana/Go-Live-1.1.17.AppImage"');
assert.equal(desktopExecArgument("/home/ana/Área de Trabalho/Go Live.AppImage"), '"/home/ana/Área de Trabalho/Go Live.AppImage"');
// % starts a field code, so a literal one is doubled.
assert.equal(desktopExecArgument("/x/100%.AppImage"), '"/x/100%%.AppImage"');
// One escape for the quoted argument, and that backslash escaped once more for the key's value.
assert.equal(desktopExecArgument("/x/a$b"), '"/x/a\\\\$b"');
assert.equal(desktopExecArgument('/x/a"b'), '"/x/a\\\\"b"');

assert.equal(isAutostartEnabled(null), false);
assert.equal(isAutostartEnabled("[Desktop Entry]\nExec=x\n"), true);
assert.equal(isAutostartEnabled("[Desktop Entry]\nX-GNOME-Autostart-enabled=true\n"), true);
assert.equal(isAutostartEnabled("[Desktop Entry]\nHidden=true\n"), false);
assert.equal(isAutostartEnabled("[Desktop Entry]\nX-GNOME-Autostart-enabled=false\n"), false);

console.log("linuxDesktopEntry: ok");
