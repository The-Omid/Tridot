import * as vscode from "vscode";
import type { ElementDots } from "@tridot/core";

/**
 * Dots next to files in the Explorer and on editor tabs.
 *
 * VS Code caps a FileDecoration badge at two characters, and it drops longer
 * badges entirely (verified in a code-server host: a three-glyph badge rendered
 * nothing, a two-character one rendered). So the badge is the single glyph "⋯"
 * — three dots in one character — and the colour carries the verdict:
 * green when all three are green, amber when some are, red when any failed,
 * grey while the evidence is missing or stale. The tooltip spells the three
 * dots out one by one, since the badge cannot.
 */
export class DotDecorationProvider implements vscode.FileDecorationProvider {
  private readonly changed = new vscode.EventEmitter<vscode.Uri | vscode.Uri[] | undefined>();
  readonly onDidChangeFileDecorations = this.changed.event;

  constructor(private readonly lookup: (path: string) => ElementDots | undefined) {}

  refresh(): void {
    this.changed.fire(undefined);
  }

  dispose(): void {
    this.changed.dispose();
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== "file") return undefined;
    const path = vscode.workspace.asRelativePath(uri, false);
    const dots = this.lookup(path);
    if (!dots) return undefined;

    const green = dots.filter((dot) => dot.state === "pass").length;
    const failed = dots.some((dot) => dot.state === "fail");
    const glyph = (state: string) => (state === "pass" ? "●" : state === "fail" ? "✕" : state === "stale" ? "◐" : "○");
    const label = dots.map((dot, index) => `${["Correctness", "Context", "Goal"][index]} ${glyph(dot.state)}`).join("\n");

    const decoration = new vscode.FileDecoration("⋯", `${path}\n${label}`, color(green, dots.length, failed));
    return decoration;
  }
}

function color(green: number, total: number, failed: boolean): vscode.ThemeColor {
  if (failed) return new vscode.ThemeColor("testing.iconFailed");
  if (green === total) return new vscode.ThemeColor("testing.iconPassed");
  if (green > 0) return new vscode.ThemeColor("list.warningForeground");
  return new vscode.ThemeColor("disabledForeground");
}
