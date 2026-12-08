// Recover an affine axis only when several independent labels agree. Sources
// can omit labels, draw logarithmic axes or contain unrelated numeric text.
export function capturedGraphAxes(svg: Element) {
  const view = svg
    .getAttribute("viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (!view || view.length !== 4 || !view.every(Number.isFinite) || !(view[2]! > 0 && view[3]! > 0)) return;
  const points = Array.from(svg.querySelectorAll("text")).flatMap((node) => {
    // Use labels in the captured coordinate system. Translated layers and
    // percentage coordinates need more information than their raw x/y values.
    if (node.closest("[transform]")) return [];
    for (let parent = node.parentElement; parent && parent !== svg; parent = parent.parentElement) {
      if (
        parent.localName === "svg" &&
        (parent.hasAttribute("viewBox") ||
          ["x", "y"].some((a) => parseFloat(parent.getAttribute(a) ?? "0") !== 0))
      )
        return [];
    }
    const label = (node.textContent ?? "").trim().replaceAll("−", "-").replace(/\s/g, "");
    const pi = /^(-?)(\d*)π(?:\/(\d+))?$/.exec(label);
    const value = pi
      ? ((pi[1] ? -1 : 1) * Number(pi[2] || 1) * Math.PI) / Number(pi[3] || 1)
      : /^[-+]?\d+(?:\.\d+)?$/.test(label)
        ? Number(label)
        : NaN;
    const coordinate = (name: string) => {
      const raw = node.getAttribute(name) ?? "";
      return /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?(?:px)?$/iu.test(raw) ? parseFloat(raw) : NaN;
    };
    const x = coordinate("x"),
      y = coordinate("y");
    return [value, x, y].every(Number.isFinite) ? [{ value, x, y, pi: !!pi }] : [];
  });
  function axis(along: "x" | "y", from: number, extent: number) {
    const groups = new Map<number, typeof points>();
    for (const point of points) {
      const key = Math.round(point[along === "x" ? "y" : "x"] * 10);
      const group = groups.get(key) ?? [];
      group.push(point);
      groups.set(key, group);
    }
    const valid = [];
    for (const row of groups.values()) {
      if (row.length < 3) continue;
      row.sort((a, b) => a[along] - b[along]);
      const first = row[0]!,
        last = row.at(-1)!;
      const scale = (last.value - first.value) / (last[along] - first[along]);
      if (!Number.isFinite(scale) || (along === "x" ? scale <= 0 : scale >= 0)) continue;
      const at = (pos: number) => first.value + (pos - first[along]) * scale;
      if (row.some((p) => Math.abs(at(p[along]) - p.value) > Math.abs(scale) * 0.5)) continue;
      const intervals = row
        .slice(1)
        .map((p, i) => Math.abs(p.value - row[i]!.value))
        .filter((n) => n > 0);
      if (!intervals.length) continue;
      const center = at(from + extent / 2),
        span = Math.abs(extent * scale),
        step = intervals.reduce((a, b) => Math.min(a, b));
      if (
        !Number.isFinite(center) ||
        !Number.isFinite(span) ||
        !(span > 0) ||
        !Number.isSafeInteger(Math.floor(center / step))
      )
        continue;
      valid.push({
        center,
        span,
        step,
        pi: row.some((p) => p.pi),
      });
    }
    if (valid.length === 1) return valid[0];
  }
  const x = axis("x", view[0]!, view[2]!),
    y = axis("y", view[1]!, view[3]!);
  if (x && y) return { x, y };
}

export function graphTickLabel(value: number, pi: boolean) {
  if (pi && value !== 0) {
    for (const denominator of [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64]) {
      const n = (value / Math.PI) * denominator,
        whole = Math.round(n);
      if (whole !== 0 && Math.abs(n - whole) < 1e-6)
        return (
          (whole < 0 ? "−" : "") +
          (Math.abs(whole) === 1 ? "" : Math.abs(whole)) +
          "π" +
          (denominator === 1 ? "" : "/" + denominator)
        );
    }
  }
  return String(Number(value.toPrecision(6)));
}
