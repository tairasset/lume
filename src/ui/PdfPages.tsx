import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'react';
import { db } from '../core/db';
import { openPdf, renderPage } from '../core/pdf';

/** Страница PDF как в файле: с таблицами, рисунками и сносками на своих местах. */
export function PdfPages({ bookId, page, onTotal }: { bookId: string; page: number; onTotal: (n: number) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let doc: PDFDocumentProxy | undefined;
    let alive = true;
    void (async () => {
      const o = await db.originals.get(bookId);
      if (!o) return setFailed(true);
      doc = await openPdf(o.data);
      if (!alive) return void doc.loadingTask.destroy();
      onTotal(doc.numPages);
      setPdf(doc);
    })().catch(() => setFailed(true));
    return () => { alive = false; void doc?.loadingTask.destroy(); };
  }, [bookId, onTotal]);
  useEffect(() => {
    if (!pdf || !host.current) return;
    let alive = true;
    void (async () => {
      const p = await pdf.getPage(page);
      const v = p.getViewport({ scale: 1 });
      const box = host.current!;
      const narrow = box.clientWidth < 760;
      const width = narrow ? box.clientWidth : Math.min(box.clientWidth, (box.clientHeight * v.width) / v.height);
      const canvas = await renderPage(p, width * Math.min(3, devicePixelRatio || 1));
      if (!alive) return;
      canvas.style.width = `${width}px`;
      canvas.setAttribute('aria-label', `Страница ${page}`);
      box.replaceChildren(canvas);
      box.scrollTop = 0;
    })().catch(() => alive && setFailed(true));
    return () => { alive = false; };
  }, [pdf, page]);
  return failed ? <p className="fatal">Не удалось показать исходный PDF.</p> : <div className="pdf-original" ref={host} />;
}
