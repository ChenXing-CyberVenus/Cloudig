/** Low priority defaults for bare fragments. Preserve explicit artwork CSS.
 * A captured web kit uses the same variables, without inheriting app chrome. */
export const visualizeSurface = `
@layer cloudig-visualize {
 :root {
  color-scheme:light;
  --color-background-primary:#f9efe0; --color-background-secondary:#fff7e9; --color-text-primary:#402c29;
  --color-text-secondary:#77534a; --color-text-info:#992f30; --color-text-inverse:#fff7ec;
  --background:var(--color-background-primary); --foreground:var(--color-text-primary); --card:var(--color-background-secondary); --card-foreground:var(--foreground);
  --popover:var(--card); --popover-foreground:var(--foreground); --primary:#992f30; --primary-foreground:#fff7ec;
  --secondary:#eddbc7; --secondary-foreground:var(--foreground); --muted:var(--secondary); --muted-foreground:#77534a;
  --accent:#f1dac6; --accent-foreground:var(--foreground); --destructive:#a2252c; --border:#d6baa1;
  --input:var(--border); --ring:var(--primary); --font-size-base:15px; --font-size-normal:var(--font-size-base);
  --font-sans:system-ui,"Microsoft YaHei UI",sans-serif; --cursor-interaction:pointer;
  --blue:#2d6498; --orange:#bb5c14; --green:#33735b; --red:#ad3946; --purple:#805598; --yellow:#9b7213;
  --viz-series-1:#2a6c86; --viz-series-2:#bb5726; --viz-series-3:#8170b0;
  --viz-series-4:#45855b; --viz-series-5:#b03c60; --viz-series-6:#977309;
 }
 :root[data-cloudig-theme="star-night"] {
  color-scheme:dark;
  --color-background-primary:#262337; --color-background-secondary:#322d47; --color-text-primary:#f0e9f6;
  --color-text-secondary:#c8bed6; --color-text-info:#c8a8f7; --color-text-inverse:#231a32;
  --primary:#c8a8f7; --primary-foreground:#231a32;
  --secondary:#413959; --muted-foreground:#c8bed6; --accent:#45375c; --destructive:#ff9a9a; --border:#605676;
  --blue:#8dcafe; --orange:#ffba74; --green:#79d8a8; --red:#ff909d; --purple:#caa3ff; --yellow:#f3d26e;
  --viz-series-1:#84cded; --viz-series-2:#ffb369; --viz-series-3:#cf9ff5;
  --viz-series-4:#7dd5ad; --viz-series-5:#f99baf; --viz-series-6:#f3d672;
 }
 * {box-sizing:border-box}
 body {margin:0; padding:14px 16px; background:var(--background);color:var(--foreground);font:400 var(--font-size-base)/1.55 var(--font-sans);overflow-wrap:anywhere}
 h1,h2,h3,p {margin:0} h1,h2,h3 {font-weight:600;line-height:1.35}
 h1{font-size:1.35em} h2{font-size:1.2em} h3{font-size:1.08em}
 hr{border:0;border-top:1px solid var(--border)} a{color:var(--primary)}
 button,input,select,textarea{font:inherit;color:inherit;accent-color:var(--primary)}
 button,summary,.cursor-interaction,.form-range{cursor:var(--cursor-interaction)}
 button:disabled{opacity:.55;cursor:default}
 :focus-visible{outline:2px solid var(--ring);outline-offset:2px}
 [hidden]{display:none!important}
 .sr-only{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden;white-space:nowrap}
 .text-small{font-size:.86em}.text-muted{color:var(--muted-foreground)}.text-destructive{color:var(--destructive)}
 .text-center{text-align:center}.text-end{text-align:end}.text-nowrap{white-space:nowrap}.tabular-nums{font-variant-numeric:tabular-nums}
 .viz-row,.viz-controls,.nav-pills{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
 .viz-controls{margin-block:12px;align-items:end;gap:14px}.viz-controls>.form-label{flex:1 1 42%;min-width:min(100%,155px)}
 .viz-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:10px}
 .card{padding:14px;border:1px solid var(--border);border-radius:12px;background:var(--card);color:var(--card-foreground)}
 .viz-stat-value{font-size:1.55em;font-weight:600;font-variant-numeric:tabular-nums}
 .viz-badge{display:inline-block;font-size:.87em;padding:2px 9px;border-radius:20px;background:var(--muted)}
 .btn,.nav-link{padding:6px 14px;border-radius:20px;border:1px solid var(--border);background:var(--card);line-height:1.45}
 .btn:hover,.nav-link:hover{background:var(--accent)}
 .btn-primary,.btn[aria-pressed="true"],.btn[aria-selected="true"],.btn.is-selected{background:var(--primary);color:var(--primary-foreground);border-color:var(--primary)}
 .nav-link,.btn-ghost{border-color:transparent;background:transparent}
 .nav-link[aria-selected="true"]{background:var(--secondary);font-weight:600}
 .btn-block,.form-label,.form-range,.form-control,.form-select{display:block;width:100%;min-width:0}
 .form-control,.form-select{border-radius:7px;padding:6px 9px;background:var(--card);border:1px solid var(--input)}
 .form-range{height:24px;margin:4px 0 6px}
 .form-check{display:inline-flex;align-items:center;gap:6px}.form-check-input{width:1.12em;height:1.12em}
 .progress{height:8px;border-radius:6px;background:var(--secondary);overflow:hidden}.progress-bar{background:var(--primary);height:100%}
 .table{width:100%;border-collapse:collapse}.table :is(th,td){border-bottom:1px solid var(--border);padding:7px 9px}
 .table-sm :is(th,td){padding:4px 6px}.table-responsive{overflow:auto}
 svg.lucide{vertical-align:-.18em}
 .cloudig-viz-tooltip{position:fixed;z-index:2147483647;pointer-events:none;padding:6px 10px;font-size:.9em;max-width:min(320px,95vw);border-radius:7px;background:var(--foreground);color:var(--background)}
 @media(max-width:400px){body{padding:10px}.btn,.nav-link{padding:6px 10px}}
 @media(pointer:coarse){.btn,.nav-link,.form-range,.form-check,.form-control,.form-select{min-height:44px}}
}
`;
