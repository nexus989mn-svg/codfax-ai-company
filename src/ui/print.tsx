'use client';
export default function Print() { return <button className="btn main noprint" onClick={() => window.print()}>Imprimir ou salvar em PDF</button>; }
