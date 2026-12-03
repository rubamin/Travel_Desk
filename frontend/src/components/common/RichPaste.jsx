import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Rich text box for Travel Options (Admin / HR <-> traveler).
 * No separate upload button: images and PDFs are PASTED (Ctrl+V) or
 * dropped straight into the text box. Images show inline; a PDF becomes a
 * "📄 name.pdf" link inside the text. Everything is kept as HTML (files as
 * data: URIs) and cleaned by sanitizeHtml before it is sent or shown.
 */

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ALLOWED_TAGS = new Set(['P', 'BR', 'DIV', 'SPAN', 'B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'IMG', 'A',
  'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'PRE', 'CODE', 'BLOCKQUOTE', 'FONT']);
const SAFE_IMG = /^data:image\/(png|jpe?g|gif|webp|bmp);base64,/i;
const SAFE_PDF = /^data:application\/pdf;base64,/i;
const SAFE_HTTP = /^https?:\/\//i;

/** Keeps only safe tags / attributes (runs in the browser, no script executes while parsing). */
export function sanitizeHtml(html) {
  const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
  const root = doc.body.firstChild;
  const clean = (node) => {
    [...node.childNodes].forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) return;
      if (child.nodeType !== Node.ELEMENT_NODE) { child.remove(); return; }
      if (!ALLOWED_TAGS.has(child.tagName)) {
        if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT'].includes(child.tagName)) {
          child.remove();
          return;
        }
        // Unknown wrapper (e.g. <section>, <o:p>): keep its content only.
        clean(child);
        child.replaceWith(...child.childNodes);
        return;
      }
      const keep = {};
      if (child.tagName === 'IMG') {
        const src = child.getAttribute('src') || '';
        if (SAFE_IMG.test(src) || SAFE_HTTP.test(src)) keep.src = src;
        else { child.remove(); return; }
        keep.alt = child.getAttribute('alt') || '';
      }
      if (child.tagName === 'A') {
        const href = child.getAttribute('href') || '';
        if (SAFE_PDF.test(href) || SAFE_HTTP.test(href)) keep.href = href;
        if (child.getAttribute('data-file')) keep['data-file'] = child.getAttribute('data-file').slice(0, 200);
      }
      if (['TD', 'TH'].includes(child.tagName)) {
        ['colspan', 'rowspan'].forEach((a) => { if (child.getAttribute(a)) keep[a] = child.getAttribute(a); });
      }
      [...child.attributes].forEach((a) => child.removeAttribute(a.name));
      Object.entries(keep).forEach(([k, v]) => child.setAttribute(k, v));
      clean(child);
    });
  };
  clean(root);
  return root.innerHTML;
}

const readAsDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(file);
});

const escapeText = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Opens a pasted PDF (data: URI) in a new tab — browsers block opening data: links directly. */
function openDataLink(href, name) {
  const [meta, b64] = href.split(',');
  const mime = (meta.match(/^data:([^;]+)/) || [])[1] || 'application/octet-stream';
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const win = window.open(url, '_blank', 'noopener');
  if (!win) {
    const a = document.createElement('a');
    a.href = url;
    a.download = name || 'document.pdf';
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const TOOLBAR = [
  { cmd: 'bold', label: 'B', title: 'Bold', style: { fontWeight: 700 } },
  { cmd: 'italic', label: 'I', title: 'Italic', style: { fontStyle: 'italic' } },
  { cmd: 'underline', label: 'U', title: 'Underline', style: { textDecoration: 'underline' } },
  { cmd: 'insertUnorderedList', label: '• List', title: 'Bulleted list' },
  { cmd: 'insertOrderedList', label: '1. List', title: 'Numbered list' }
];

/** Editable box. `onChange(html)`; `resetKey` change clears it. */
export const RichPasteEditor = ({ onChange, placeholder, minHeight = 160, resetKey, disabled = false }) => {
  const ref = useRef(null);
  const [note, setNote] = useState('');
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    if (ref.current) ref.current.innerHTML = '';
    setEmpty(true);
    setNote('');
  }, [resetKey]);

  const emit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const html = el.innerHTML;
    setEmpty(!el.textContent.trim() && !el.querySelector('img, a'));
    onChange(html);
  }, [onChange]);

  const insertHtml = (html) => {
    ref.current?.focus();
    document.execCommand('insertHTML', false, html);
    emit();
  };

  const addFiles = async (files) => {
    const list = [...files];
    const skipped = [];
    for (const file of list) {
      if (file.size > MAX_FILE_BYTES) { skipped.push(`${file.name} (over 8 MB)`); continue; }
      const isImage = /^image\/(png|jpe?g|gif|webp|bmp)$/i.test(file.type);
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      if (!isImage && !isPdf) { skipped.push(`${file.name} (only images and PDF)`); continue; }
      // eslint-disable-next-line no-await-in-loop
      let dataUrl = await readAsDataUrl(file);
      if (isPdf && !dataUrl.startsWith('data:application/pdf')) dataUrl = dataUrl.replace(/^data:[^;]*;/, 'data:application/pdf;');
      if (isImage) {
        insertHtml(`<img src="${dataUrl}" alt="${escapeText(file.name || 'image')}"><br>`);
      } else {
        const name = escapeText(file.name || 'document.pdf');
        insertHtml(`<a href="${dataUrl}" data-file="${name}">📄 ${name}</a>&nbsp;<br>`);
      }
    }
    setNote(skipped.length ? `Not added: ${skipped.join(', ')}.` : '');
  };

  const onPaste = (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) {
      e.preventDefault();
      addFiles(files);
      return;
    }
    const html = e.clipboardData?.getData('text/html');
    if (html) {
      e.preventDefault();
      insertHtml(sanitizeHtml(html));
    }
  };

  const onDrop = (e) => {
    const files = [...(e.dataTransfer?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  };

  return (
    <div className="border rounded bg-white">
      <div className="d-flex flex-wrap gap-1 border-bottom p-1 bg-light">
        {TOOLBAR.map((t) => (
          <button key={t.cmd} type="button" className="btn btn-sm btn-light border" title={t.title} style={t.style} disabled={disabled}
            onMouseDown={(e) => { e.preventDefault(); document.execCommand(t.cmd); emit(); }}>
            {t.label}
          </button>
        ))}
        <span className="small text-muted align-self-center ms-2">Paste (Ctrl+V) or drop screenshots / PDF right here</span>
      </div>
      <div className="position-relative">
        {empty && placeholder && (
          <div className="position-absolute text-muted small p-2" style={{ pointerEvents: 'none' }}>{placeholder}</div>
        )}
        <div
          ref={ref}
          className="p-2 td-rich-paste"
          contentEditable={!disabled}
          suppressContentEditableWarning
          style={{ minHeight, maxHeight: 480, overflowY: 'auto', outline: 'none' }}
          onInput={emit}
          onBlur={emit}
          onPaste={onPaste}
          onDrop={onDrop}
          onDragOver={(e) => e.preventDefault()}
        />
      </div>
      {note && <div className="small text-danger px-2 pb-1">{note}</div>}
      <style>{'.td-rich-paste img, .td-rich-view img { max-width: 100%; height: auto; border-radius: 4px; margin: 4px 0; }'}</style>
    </div>
  );
};

/** Read-only view of a stored message (sanitized again; PDFs open on click). */
export const RichHtmlView = ({ html }) => {
  const onClick = (e) => {
    const a = e.target.closest?.('a');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    e.preventDefault();
    if (href.startsWith('data:')) openDataLink(href, a.getAttribute('data-file'));
    else if (SAFE_HTTP.test(href)) window.open(href, '_blank', 'noopener');
  };
  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div className="td-rich-view" onClick={onClick} style={{ overflowWrap: 'anywhere' }}
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: sanitizeHtml(html) }} />
  );
};
