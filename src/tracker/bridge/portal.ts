/** Where the tracker's dialogs and menus render: on <body>, but still inside the tracker's styles. */
export function portalHost(): HTMLElement {
  const existing = document.getElementById("bpt-portal");
  if (existing) return existing;
  const host = document.createElement("div");
  host.id = "bpt-portal";
  host.className = "bpt bpt-portal";
  document.body.append(host);
  return host;
}
