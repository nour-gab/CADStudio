/**
 * The page's clipboard (Step 27), shared by every drawing this tab opens. COPYCLIP writes the
 * text here and to the system clipboard: synchronously through the copy event's DataTransfer when
 * Ctrl+C started it (every browser allows that), otherwise through the async Clipboard API, which
 * may be refused without a user gesture (the text still pastes in this tab). A paste event puts
 * the system clipboard's text here before PASTECLIP reads it, so another tab's copy pastes.
 */
export const appClipboard = {
  text: null as string | null,
  /** The copy or cut event in progress: writes go to its DataTransfer. */
  event: null as DataTransfer | null,
  write(text: string): void {
    this.text = text;
    if (this.event) this.event.setData("text/plain", text);
    else void globalThis.navigator?.clipboard?.writeText(text).catch(() => {});
  },
  read(): string | null {
    return this.text;
  },
};
