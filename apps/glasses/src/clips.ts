export interface ClipAuth {
  url: string;
  token: string;
}

export interface ClipRow {
  id: string;
  source: string;
  bytes: number;
  createdAt: string;
}

export interface ClipPanel {
  reload(): Promise<void>;
}

/** Phone WebView list. `<audio>` cannot send the bridge key, so each clip is fetched and played from a blob URL. */
export function mountClipPanel(
  list: HTMLElement,
  note: HTMLElement,
  auth: () => ClipAuth | null,
): ClipPanel {
  const urls = new Map<string, string>();

  async function reload(): Promise<void> {
    const session = auth();
    if (!session) {
      note.textContent = "Connect to the bridge to play clips on this phone.";
      return;
    }
    const response = await fetch(`${session.url}/mic-test/clips`, {
      headers: { authorization: `Bearer ${session.token}` },
    });
    if (!response.ok) {
      note.textContent = `Clip list failed (${response.status}).`;
      return;
    }
    const body = (await response.json()) as { clips?: ClipRow[] };
    const clips = body.clips ?? [];
    note.textContent = clips.length
      ? "Play a clip here. The SDK does not name AirPods versus the phone mic, so compare by ear."
      : "No clips yet. Record one on the glasses.";
    const seen = new Set(clips.map((clip) => clip.id));
    for (const [id, url] of urls) {
      if (seen.has(id)) continue;
      URL.revokeObjectURL(url);
      urls.delete(id);
    }
    list.replaceChildren();
    for (const clip of clips) {
      const item = document.createElement("li");
      const label = document.createElement("div");
      label.textContent = `${clip.source}  ${clip.createdAt}  ${clip.bytes} bytes`;
      const audio = document.createElement("audio");
      audio.controls = true;
      audio.preload = "none";
      item.append(label, audio);
      list.append(item);
      const cached = urls.get(clip.id);
      if (cached) {
        audio.src = cached;
        continue;
      }
      void fetch(`${session.url}/mic-test/clips/${encodeURIComponent(clip.id)}`, {
        headers: { authorization: `Bearer ${session.token}` },
      })
        .then((file) => (file.ok ? file.blob() : null))
        .then((blob) => {
          if (!blob) return;
          const href = URL.createObjectURL(blob);
          urls.set(clip.id, href);
          audio.src = href;
        });
    }
  }

  return { reload };
}
