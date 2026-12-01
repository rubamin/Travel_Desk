import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';

// Small rich-text editor for e-mail bodies (Main Admin > Email Templates).
// Built on contentEditable, so no extra package is needed. "HTML" switches
// to the raw HTML for anything the toolbar can't do. The parent can call
// ref.insertText('{{name}}') to drop a placeholder where the cursor was.

const TOOLBAR = [
  { cmd: 'bold', label: 'B', title: 'Bold', style: { fontWeight: 700 } },
  { cmd: 'italic', label: 'I', title: 'Italic', style: { fontStyle: 'italic' } },
  { cmd: 'underline', label: 'U', title: 'Underline', style: { textDecoration: 'underline' } },
  { cmd: 'insertUnorderedList', label: '• List', title: 'Bulleted list' },
  { cmd: 'insertOrderedList', label: '1. List', title: 'Numbered list' },
  { cmd: 'justifyLeft', label: 'Left', title: 'Align left' },
  { cmd: 'justifyCenter', label: 'Center', title: 'Align centre' },
  { cmd: 'removeFormat', label: 'Clear', title: 'Remove formatting' }
];

const RichTextEditor = forwardRef(({ value, onChange, minHeight = 220 }, ref) => {
  const editorRef = useRef(null);
  const textareaRef = useRef(null);
  const savedRange = useRef(null);
  const [htmlMode, setHtmlMode] = useState(false);

  // Only push `value` into the editor when it changed from outside
  // (loading a template, "Restore default"), so typing never moves the cursor.
  useEffect(() => {
    const el = editorRef.current;
    if (!htmlMode && el && el.innerHTML !== value) {
      el.innerHTML = value || '';
    }
  }, [value, htmlMode]);

  const emit = useCallback(() => {
    if (editorRef.current) onChange(editorRef.current.innerHTML);
  }, [onChange]);

  const rememberSelection = () => {
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && editorRef.current?.contains(selection.anchorNode)) {
      savedRange.current = selection.getRangeAt(0).cloneRange();
    }
  };

  const restoreSelection = () => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const selection = window.getSelection();
    if (savedRange.current && selection) {
      selection.removeAllRanges();
      selection.addRange(savedRange.current);
    }
  };

  const run = (cmd, arg = null) => {
    restoreSelection();
    document.execCommand(cmd, false, arg);
    rememberSelection();
    emit();
  };

  const addLink = () => {
    rememberSelection();
    const url = window.prompt('Link address (https://...)', 'https://');
    if (url && url !== 'https://') run('createLink', url);
  };

  const addImage = () => {
    rememberSelection();
    const url = window.prompt('Image address (https://...). The image must be reachable from the internet.', 'https://');
    if (url && url !== 'https://') run('insertImage', url);
  };

  useImperativeHandle(ref, () => ({
    insertText(text) {
      if (htmlMode) {
        const ta = textareaRef.current;
        if (!ta) return;
        const start = ta.selectionStart ?? ta.value.length;
        const end = ta.selectionEnd ?? start;
        const next = ta.value.slice(0, start) + text + ta.value.slice(end);
        onChange(next);
        requestAnimationFrame(() => {
          ta.focus();
          ta.selectionStart = start + text.length;
          ta.selectionEnd = start + text.length;
        });
        return;
      }
      run('insertText', text);
    }
  }));

  return (
    <div className="border rounded">
      <div className="d-flex flex-wrap gap-1 p-1 border-bottom bg-light">
        {TOOLBAR.map((b) => (
          <button
            key={b.cmd}
            type="button"
            className="btn btn-sm btn-outline-secondary"
            title={b.title}
            style={b.style}
            disabled={htmlMode}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => run(b.cmd)}
          >
            {b.label}
          </button>
        ))}
        <label className="btn btn-sm btn-outline-secondary mb-0" title="Text colour" style={{ opacity: htmlMode ? 0.5 : 1 }}>
          Colour
          <input
            type="color"
            className="ms-1 align-middle"
            style={{ width: 22, height: 18, padding: 0, border: 0 }}
            disabled={htmlMode}
            onMouseDown={rememberSelection}
            onChange={(e) => run('foreColor', e.target.value)}
          />
        </label>
        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={htmlMode} onMouseDown={(e) => e.preventDefault()} onClick={addLink}>Link</button>
        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={htmlMode} onMouseDown={(e) => e.preventDefault()} onClick={addImage}>Image</button>
        <button
          type="button"
          className={`btn btn-sm ms-auto ${htmlMode ? 'btn-secondary' : 'btn-outline-secondary'}`}
          title="Edit the raw HTML"
          onClick={() => setHtmlMode((m) => !m)}
        >
          {htmlMode ? 'Back to editor' : 'HTML'}
        </button>
      </div>

      {htmlMode ? (
        <textarea
          ref={textareaRef}
          className="form-control border-0 font-monospace"
          style={{ minHeight, fontSize: 13 }}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <div
          ref={editorRef}
          className="p-2"
          style={{ minHeight, outline: 'none', overflowY: 'auto', maxHeight: 480 }}
          contentEditable
          suppressContentEditableWarning
          onInput={emit}
          // Paste as plain text: copied text otherwise brings its own font
          // and size into the e-mail.
          onPaste={(e) => {
            const text = e.clipboardData?.getData('text/plain');
            if (text === undefined) return;
            e.preventDefault();
            document.execCommand('insertText', false, text);
            rememberSelection();
            emit();
          }}
          onBlur={() => { rememberSelection(); emit(); }}
          onKeyUp={rememberSelection}
          onMouseUp={rememberSelection}
        />
      )}
    </div>
  );
});

RichTextEditor.displayName = 'RichTextEditor';

export default RichTextEditor;
