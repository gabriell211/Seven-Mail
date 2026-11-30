import { useEffect, useRef, useState } from "react";
import { open, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Icon } from "../icons";
import { bridge } from "../lib/bridge";
import type { MailAttachmentInfo, MailAttachmentPreview, MailMessage } from "../types";
import { CommandMenu } from "./CommandMenu";

const rasterMime = /^image\/(png|jpeg|gif|webp|bmp)$/i;
const rasterData = /^data:image\/(png|jpeg|gif|webp|bmp);base64,[a-z0-9+/=]+$/i;
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function ReceivedAttachments({ message, canCopy }: { message: MailMessage; canCopy: boolean }) {
  const { accountId, id } = message;
  const [items, setItems] = useState<MailAttachmentInfo[] | null>(null);
  const [hasInline, setHasInline] = useState(false);
  const [thumbnails, setThumbnails] = useState<Record<number, string>>({});
  const [preview, setPreview] = useState<MailAttachmentPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const previewRequest = useRef(0);
  const alive = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; ++previewRequest.current; };
  }, []);

  useEffect(() => {
    let disposed = false;
    setItems(null);
    setThumbnails({});
    setError("");
    void (async () => {
      try {
        const all = await bridge.listMessageAttachments(accountId, id);
        const files = all.filter(item => !item.inline);
        if (disposed) return;
        setHasInline(all.some(item => item.inline));
        setItems(files);
        // Only bounded, locally received raster attachments; never fetch remote images.
        for (const item of files.filter(file => rasterMime.test(file.mime) && file.size <= 512 * 1024).slice(0, 8)) {
          if (disposed) break;
          try {
            const result = await bridge.previewMessageAttachment(accountId, id, item.index);
            const url = result.dataUrl;
            if (!disposed && result.kind === "image" && url && url.length <= 750_000 && rasterData.test(url)) {
              setThumbnails(current => ({ ...current, [item.index]: url }));
            }
          } catch { /* The file icon remains available when thumbnail generation fails. */ }
        }
      } catch (reason) {
        if (!disposed) setError(errorText(reason));
      }
    })();
    return () => { disposed = true; };
  }, [accountId, id, attempt]);

  async function previewOne(item: MailAttachmentInfo) {
    const request = ++previewRequest.current;
    setError("");
    setPreview(null);
    setPreviewBusy(true);
    try {
      const result = await bridge.previewMessageAttachment(accountId, id, item.index);
      if (alive.current && request === previewRequest.current) setPreview(result);
    } catch (reason) {
      if (alive.current && request === previewRequest.current) setError(errorText(reason));
    } finally {
      if (alive.current && request === previewRequest.current) setPreviewBusy(false);
    }
  }

  function closePreview() {
    ++previewRequest.current;
    setPreview(null);
    setPreviewBusy(false);
  }

  async function saveOne(item: MailAttachmentInfo) {
    if (!canCopy || saveBusy) return;
    setSaveBusy(true);
    setError("");
    try {
      const destination = await saveDialog({ defaultPath: item.name.replace(/[\\/]/g, "_") });
      if (destination) await bridge.saveMessageAttachment(accountId, id, item.index, destination);
    } catch (reason) {
      if (alive.current) setError(errorText(reason));
    } finally {
      if (alive.current) setSaveBusy(false);
    }
  }

  async function saveAll() {
    if (!canCopy || saveBusy || !items?.length || hasInline) return;
    setSaveBusy(true);
    setError("");
    try {
      const directory = await open({ directory: true, multiple: false });
      if (typeof directory !== "string") return;
      // Use the native bulk export only when no inline parts are being hidden.
      // Otherwise let the user explicitly choose each visible attachment.
      await bridge.saveAllMessageAttachments(accountId, id, directory);
    } catch (reason) {
      if (alive.current) setError(errorText(reason));
    } finally {
      if (alive.current) setSaveBusy(false);
    }
  }

  return <section className="received-attachments" aria-label="Anexos recebidos">
    {items === null && !error && <small role="status">Carregando anexos...</small>}
    {error && <div className="form-error" role="alert">{error}{items === null && <button type="button" className="secondary" onClick={() => setAttempt(value => value + 1)}>Tentar novamente</button>}</div>}
    {items?.length === 0 && <small>Nenhum anexo disponível localmente. Sincronize a mensagem novamente, se necessário.</small>}
    {items && items.length > 0 && <>
      <div className="received-attachment-grid">
        {items.map(item => <article className="received-attachment-card" key={item.index}>
          <button type="button" className="received-attachment-main" title={item.name} aria-label={`Visualizar ${item.name}`} onClick={() => void previewOne(item)}>
            <span className="received-attachment-thumbnail">
              {thumbnails[item.index] ? <img src={thumbnails[item.index]} alt="" onError={() => setThumbnails(current => { const next = { ...current }; delete next[item.index]; return next; })} /> : <Icon name={rasterMime.test(item.mime) ? "image" : "draft"} size={24}/>}
            </span>
            <span className="received-attachment-meta"><span>{item.name}</span><small>{humanSize(item.size)}</small></span>
          </button>
          <CommandMenu label={`Opções de ${item.name}`} className="received-attachment-menu" triggerIcon="chevron">
            <button type="button" onClick={() => void previewOne(item)}><Icon name="expand" size={15}/> Visualizar</button>
            <button type="button" disabled={!canCopy || saveBusy} onClick={() => void saveOne(item)}><Icon name="download" size={15}/> Baixar / salvar como</button>
            {items.length > 1 && !hasInline && <button type="button" disabled={!canCopy || saveBusy} onClick={() => void saveAll()}><Icon name="download" size={15}/> Baixar todos</button>}
          </CommandMenu>
        </article>)}
      </div>
      {(previewBusy || preview) && <div className="attachment-preview received-attachment-preview">
        <header><b title={preview?.name}>{preview?.name ?? "Carregando..."}</b>{preview && <small>{humanSize(preview.size)}</small>}<button type="button" className="icon-button" aria-label="Fechar pré-visualização" onClick={closePreview}><Icon name="x" size={15}/></button></header>
        {previewBusy ? <div className="mini-empty" role="status">Preparando pré-visualização...</div> :
          preview?.kind === "image" && preview.dataUrl && rasterData.test(preview.dataUrl) ? <img src={preview.dataUrl} alt={preview.name}/> :
          preview?.kind === "pdf" && preview.dataUrl?.startsWith("data:application/pdf;base64,") ? <iframe title={preview.name} src={preview.dataUrl} sandbox=""/> :
          <pre>{preview?.text ?? "Pré-visualização indisponível para este formato. Salve o arquivo se confiar no remetente."}</pre>}
      </div>}
    </>}
  </section>;
}
