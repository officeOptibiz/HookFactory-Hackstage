import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mobile-page" style={{ justifyContent: "center", textAlign: "center", alignItems: "center" }}>
      <div className="mono c-accent">404</div>
      <h1 className="h1">Pagina nu există</h1>
      <p className="c-fg4">Link-ul poate fi greșit sau a expirat.</p>
      <Link href="/tracks" className="btn btn-primary">Înapoi la piese</Link>
    </div>
  );
}
