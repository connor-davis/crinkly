// Keep full-width artwork independent of the frequently updated board.
import { useState, useContext } from "react";
import { z } from "zod";
import { ImagePlus, RotateCcw } from "lucide-react";
import { bannerImage, bannerLimit, stripHeaders } from "../../domain/banner";
import { publicBoard } from "../../app/sessionContext";
import { useRecord } from "../../app/firebase";
import { Button } from "../../components/ui/button";
import type { Tournament } from "../../app/tournaments";
const art = z.strictObject({ version: z.int(), image: bannerImage.nullable() });
const fallback = import.meta.env.BASE_URL + "club-break.svg";

export function useSelectedEvent() {
  const { tournament, tournaments } = useContext(publicBoard);
  return tournaments?.find((t) => t.id === tournament);
}
function useImage(t?: Tournament) {
  const record = useRecord(
    t?.bannerVersion ? "events/" + t.id + "/views/banner" : undefined,
    art,
  );
  return record?.value?.version === t?.bannerVersion
    ? record?.value?.image
    : null;
}
function bannerLines(name: string) {
  const text = Array.from(name.trim().replace(/\s+/g, " "));
  if (text.length < 12) return [text.join("")];
  const mid = text.length / 2;
  let split = Math.ceil(mid);
  for (let i = 1; i < text.length; i++) {
    if (
      text[i] === " " &&
      (text[split] !== " " || Math.abs(i - mid) < Math.abs(split - mid))
    )
      split = i;
  }
  return [
    text.slice(0, split).join("").trim(),
    text.slice(split).join("").trim(),
  ];
}
function Picture({ src, name }: { src?: string | null; name?: string }) {
  const [bad, setBad] = useState<string>();
  if (!src || bad === src) {
    const lines = bannerLines(name?.trim() || "Crinkly");
    return (
      <div className="clubGraphic" aria-hidden="true">
        <img
          className="eventArt"
          width="1440"
          height="320"
          alt=""
          src={fallback}
        />
        <svg viewBox="0 0 1440 320">
          {lines.map((line, i) => {
            const size = lines.length === 1 ? 116 : 73;
            return (
              <text
                key={i}
                x="338"
                y={lines.length === 1 ? 168 : 119 + i * 69}
                fontSize={size}
                ref={(node) => {
                  if (!node) return;
                  const fit = () => {
                    if (node.isConnected) {
                      node.removeAttribute("textLength");
                      if (node.getComputedTextLength() > 507)
                        node.setAttribute("textLength", "507");
                    }
                  };
                  fit();
                  void document.fonts.ready.then(fit);
                }}
                lengthAdjust="spacingAndGlyphs"
              >
                {line}
              </text>
            );
          })}
        </svg>
      </div>
    );
  }

  return (
    <img
      className="eventArt"
      width="1440"
      height="320"
      alt=""
      src={src}
      onError={() => setBad(src)}
    />
  );
}
export function Banner({ event }: { event?: Tournament }) {
  const src = useImage(event);
  return <Picture src={src} name={event?.name} />;
}
async function resize(file: File) {
  if (
    !["image/jpeg", "image/webp", "image/png"].includes(file.type) ||
    file.size > 10 * 1024 * 1024
  )
    throw Error("Choose a PNG, JPEG or WebP under 10 MB.");
  const image = await createImageBitmap(file).catch(() => {
    throw Error("That file could not be opened. Try another image.");
  });
  try {
    const ratio = image.width / image.height;
    if (ratio < 2 || ratio > 6)
      throw Error(
        "Choose a wide image between 2:1 and 6:1. Try 1440 × 320 px.",
      );
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    for (
      let scale = Math.min(1, 1600 / image.width, 640 / image.height);
      scale > 0;
      scale *= 0.78
    ) {
      canvas.width = Math.floor(image.width * scale);
      canvas.height = Math.max(
        Math.ceil(canvas.width / 6),
        Math.round(canvas.width / ratio),
      );
      ctx.fillStyle = "#101011";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.92, 0.82, 0.72]) {
        const url = stripHeaders(canvas.toDataURL("image/jpeg", quality));
        if (url.length <= bannerLimit && bannerImage.safeParse(url).success)
          return url;
      }
      if (canvas.width < 800) break;
    }
    throw Error("Choose a simpler image or export it as a smaller JPEG.");
  } finally {
    image.close();
  }
}
export function useBannerEditor(existing: boolean, name: string) {
  const event = useSelectedEvent();
  const current = useImage(existing ? event : undefined);
  const [image, setImage] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const src = image === undefined ? current : image;
  return {
    busy,
    change: image === undefined ? {} : { banner: image },
    editor: (
      <div className="artEditor">
        <strong>Tournament banner</strong>
        <p>
          Public artwork · 1440 × 320 px recommended. Keep private details out
          of the image.
        </p>
        <div className="artPreview">
          {["Desktop", "Phone"].map((label) => (
            <figure key={label}>
              <Picture src={src} name={name} />
              <figcaption>{label}</figcaption>
            </figure>
          ))}
        </div>
        <div className="artActions">
          <label className="artUpload">
            <ImagePlus size={17} />
            {src ? "Replace banner" : "Upload banner"}
            <input
              aria-label="Tournament banner"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setBusy(true);
                setError("");
                try {
                  setImage(await resize(file));
                } catch (e) {
                  setError(
                    e instanceof Error ? e.message : "Try another image.",
                  );
                } finally {
                  setBusy(false);
                }
              }}
            />
          </label>
          {src && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setImage(existing && event?.bannerVersion ? null : undefined);
                setError("");
              }}
            >
              <RotateCcw />
              Use Crinkly branding
            </Button>
          )}
        </div>
        {busy && <p role="status">Preparing banner…</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    ),
  };
}
