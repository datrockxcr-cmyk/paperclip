import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Issue } from "@paperclipai/shared";
import { issuesApi } from "@/api/issues";
import { projectsApi } from "@/api/projects";
import { useCompany } from "../context/CompanyContext";
import { Link } from "@/lib/router";
import { issueUrl } from "@/lib/utils";

// Topic = first rule whose pattern matches the title.
// ponytail: keyword rules for the thesis project; switch to issue labels once tasks carry them.
const TOPICS: { name: string; test: RegExp }[] = [
  { name: "每日輪班", test: /每日輪班/ },
  { name: "人類決策", test: /問人類/ },
  { name: "RQ3 · OGS 三維模型", test: /RQ3|OGS|gmsh|三維|頭前溪|MFLS/ },
  { name: "RQ2 · 地下水 K / U", test: /RQ2|含水層|水力|梯度|觀測井|環評|地下水流速|U 倍率|U 情境|水位/ },
  { name: "RQ1 · q_l,max", test: /RQ1|q_l,max|Nanke|circavg|5\.1/ },
  { name: "寫作 / 大綱", test: /OUTLINE|寫作|Writer|報告|措辭/ },
  { name: "文獻", test: /文獻|筆記|Collector|Analyst|DOI|PDF|來源/ },
];
const OTHER = "其他";
const topicOf = (title: string) => TOPICS.find((t) => t.test.test(title))?.name ?? OTHER;

const COL_W = 230, NODE_W = 200, NODE_H = 30, ROW_H = 38, TOP = 56, LEFT = 16;

type Edge = { from: string; to: string; kind: "parent" | "blocks" | "mentions" };

export function TaskGraph() {
  const { selectedCompanyId: companyId } = useCompany();
  const [projectId, setProjectId] = useState<string>("");
  const [showShifts, setShowShifts] = useState(true);
  const [focus, setFocus] = useState<string | null>(null);

  const { data: projects = [] } = useQuery({
    queryKey: ["task-graph", "projects", companyId],
    queryFn: () => projectsApi.list(companyId!),
    enabled: !!companyId,
  });
  const activeProject = projectId || projects.find((p) => p.status === "in_progress")?.id || "";

  const { data: issues = [], isLoading } = useQuery({
    queryKey: ["task-graph", "issues", companyId, activeProject],
    queryFn: () => issuesApi.listAll(companyId!, { projectId: activeProject || undefined, includeBlockedBy: true }),
    enabled: !!companyId,
  });

  const graph = useMemo(() => {
    const list = (issues as Issue[])
      .filter((i) => showShifts || topicOf(i.title) !== "每日輪班")
      .sort((a, b) => (a.issueNumber ?? 0) - (b.issueNumber ?? 0));
    const byId = new Map(list.map((i) => [i.id, i]));
    const byIdent = new Map(list.map((i) => [i.identifier, i]));
    const order = [...TOPICS.map((t) => t.name), OTHER];
    const cols = order
      .map((name) => ({ name, items: list.filter((i) => topicOf(i.title) === name) }))
      .filter((c) => c.items.length);
    const pos = new Map<string, { x: number; y: number }>();
    cols.forEach((c, ci) => c.items.forEach((i, ri) => pos.set(i.id, { x: LEFT + ci * COL_W, y: TOP + ri * ROW_H })));

    const edges: Edge[] = [];
    for (const i of list) {
      if (i.parentId && byId.has(i.parentId)) edges.push({ from: i.parentId, to: i.id, kind: "parent" });
      for (const b of (i as Issue & { blockedBy?: { id: string }[] }).blockedBy ?? [])
        if (byId.has(b.id)) edges.push({ from: b.id, to: i.id, kind: "blocks" });
      for (const m of i.title.match(/[A-Z]+-\d+/g) ?? []) {
        const t = byIdent.get(m);
        if (t && t.id !== i.id && t.id !== i.parentId) edges.push({ from: t.id, to: i.id, kind: "mentions" });
      }
    }
    const height = TOP + Math.max(1, ...cols.map((c) => c.items.length)) * ROW_H + 20;
    return { cols, pos, edges, byId, width: LEFT * 2 + cols.length * COL_W, height };
  }, [issues, showShifts]);

  const neighbors = useMemo(() => {
    if (!focus) return null;
    const s = new Set([focus]);
    for (const e of graph.edges) if (e.from === focus || e.to === focus) { s.add(e.from); s.add(e.to); }
    return s;
  }, [focus, graph.edges]);

  const focused = focus ? graph.byId.get(focus) : null;
  const related = focused ? graph.edges.filter((e) => e.from === focus || e.to === focus) : [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-4 border-b border-border px-6 py-3">
        <h1 className="text-sm font-semibold uppercase">Task Graph</h1>
        <select className="border border-border bg-background px-2 py-1 text-xs" value={activeProject}
          onChange={(e) => { setProjectId(e.target.value); setFocus(null); }}>
          <option value="">All projects</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={showShifts} onChange={(e) => setShowShifts(e.target.checked)} /> 顯示每日輪班
        </label>
        <span className="ml-auto flex gap-4 text-[10px] uppercase tracking-widest text-muted-foreground">
          <span>── 子任務</span><span style={{ color: "var(--ring)" }}>- - 阻擋</span><span>··· 提及</span>
        </span>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-auto" onClick={() => setFocus(null)}>
          {isLoading ? <p className="p-6 text-xs text-muted-foreground">Loading…</p> : (
            <svg width={graph.width} height={graph.height} className="block">
              {graph.cols.map((c, ci) => (
                <g key={c.name}>
                  <text x={LEFT + ci * COL_W} y={22} fontSize={10} letterSpacing="0.14em" fill="var(--muted-foreground)">
                    {String(ci + 1).padStart(2, "0")} · {c.name} ({c.items.length})
                  </text>
                  <line x1={LEFT + ci * COL_W} x2={LEFT + ci * COL_W + NODE_W} y1={32} y2={32} stroke="var(--border)" />
                </g>
              ))}
              {graph.edges.map((e, k) => {
                const a = graph.pos.get(e.from)!, b = graph.pos.get(e.to)!;
                const on = !neighbors || (neighbors.has(e.from) && neighbors.has(e.to) && (e.from === focus || e.to === focus));
                const same = a.x === b.x;
                const x1 = same ? a.x + NODE_W : a.x < b.x ? a.x + NODE_W : a.x, y1 = a.y + NODE_H / 2;
                const x2 = same ? b.x + NODE_W : a.x < b.x ? b.x : b.x + NODE_W, y2 = b.y + NODE_H / 2;
                const bend = same ? 18 + Math.min(Math.abs(y2 - y1) / 8, 14) : (x2 - x1) / 2;
                const d = same ? `M${x1},${y1} C${x1 + bend},${y1} ${x2 + bend},${y2} ${x2},${y2}` : `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
                return <path key={k} d={d} fill="none"
                  stroke={e.kind === "blocks" ? "var(--ring)" : "var(--foreground)"}
                  strokeDasharray={e.kind === "blocks" ? "5 4" : e.kind === "mentions" ? "1 4" : undefined}
                  strokeOpacity={on ? (focus ? 0.9 : 0.22) : 0.04} />;
              })}
              {graph.cols.flatMap((c) => c.items).map((i) => {
                const p = graph.pos.get(i.id)!;
                const dim = neighbors && !neighbors.has(i.id);
                const hot = i.status === "in_progress" || i.status === "blocked" || i.status === "in_review";
                return (
                  <g key={i.id} transform={`translate(${p.x},${p.y})`} opacity={dim ? 0.18 : i.status === "done" || i.status === "cancelled" ? 0.6 : 1}
                    style={{ cursor: "pointer" }} onClick={(ev) => { ev.stopPropagation(); setFocus(i.id === focus ? null : i.id); }}>
                    <title>{`${i.identifier} · ${i.status}\n${i.title}`}</title>
                    <rect width={NODE_W} height={NODE_H} fill="var(--card)"
                      stroke={i.id === focus ? "var(--primary)" : hot ? "var(--ring)" : "var(--border)"}
                      strokeDasharray={i.status === "blocked" ? "4 3" : undefined} />
                    <text x={8} y={19} fontSize={10} fill={hot ? "var(--ring)" : "var(--muted-foreground)"}>{i.identifier}</text>
                    <text x={62} y={19} fontSize={11} fill="var(--foreground)">
                      {i.title.length > 13 ? i.title.slice(0, 13) + "…" : i.title}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>
        {focused && (
          <aside className="w-80 shrink-0 overflow-auto border-l border-border p-4 text-xs">
            <p className="uppercase tracking-widest" style={{ color: "var(--ring)" }}>Selected · {focused.identifier}</p>
            <p className="mt-2 text-sm text-foreground">{focused.title}</p>
            <p className="mt-1 text-muted-foreground">{topicOf(focused.title)} · {focused.status}</p>
            <Link to={issueUrl(focused)} className="mt-3 inline-block border border-border px-2 py-1 hover:bg-accent">開啟任務 →</Link>
            <p className="mt-5 uppercase tracking-widest text-muted-foreground">Links ({related.length})</p>
            <ul className="mt-2 space-y-1.5">
              {related.map((e, k) => {
                const other = graph.byId.get(e.from === focus ? e.to : e.from)!;
                const dir = e.kind === "parent" ? (e.from === focus ? "子任務" : "上層任務") : e.kind === "blocks" ? (e.from === focus ? "阻擋了" : "被阻擋於") : (e.from === focus ? "被提及於" : "提及");
                return (
                  <li key={k}>
                    <button type="button" className="text-left hover:text-foreground" onClick={() => setFocus(other.id)}>
                      <span className="text-muted-foreground">{dir} · </span>{other.identifier} {other.title}
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>
        )}
      </div>
    </div>
  );
}
