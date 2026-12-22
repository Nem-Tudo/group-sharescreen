// The two rules of the .desktop format that are easy to get wrong, apart from
// linuxDesktop.ts so they can be tested (lib/linuxDesktopEntry.test.mts).

/**
 * A path as one argument of an `Exec=` line. Quoted always, since people keep
 * AppImages in folders with spaces ("Área de Trabalho"). Two rounds of
 * escaping, which is what the specification asks for: one for the quoted
 * argument, and one for the value of the key itself. `%` starts a field code,
 * so a literal one is doubled.
 */
export function desktopExecArgument(file: string): string {
  const quoted = `"${file.replace(/[\\"`$]/g, (char) => `\\${char}`)}"`;
  return quoted.replace(/\\/g, "\\\\").replace(/%/g, "%%");
}

/**
 * Whether an autostart entry is on. Desktops turn one off without deleting it,
 * either with the standard key or with GNOME's, and our switch has to read "off"
 * when the person did it there.
 */
export function isAutostartEnabled(content: string | null): boolean {
  if (content === null) return false;
  return !/^\s*Hidden\s*=\s*true\s*$/im.test(content) && !/^\s*X-GNOME-Autostart-enabled\s*=\s*false\s*$/im.test(content);
}
