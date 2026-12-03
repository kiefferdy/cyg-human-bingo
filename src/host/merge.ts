import type { Prompt } from "../../shared/domain";

const editableFields = ["kind", "title", "instruction", "detail", "example"] as const;
export type EditableField = typeof editableFields[number];
export type Difference = {
  key: string;
  name: string;
  yours: string;
  saved: string;
};

export const fieldNames: Record<EditableField, string> = {
  kind: "Type", title: "Card title", instruction: "Player instructions",
  detail: "Detail to remember", example: "Example answer"
};

export function mergeDrafts(
  base: Prompt[], yours: Prompt[], saved: Prompt[], choices: Record<string, "yours" | "saved">
) {
  const differences: Difference[] = [];
  const mineById = new Map(yours.map(p => [p.id, p]));
  const savedById = new Map(saved.map(p => [p.id, p]));
  const baseById = new Map(base.map(p => [p.id, p]));
  const members = new Map<string, Prompt>();
  for (const id of new Set([...mineById.keys(), ...savedById.keys()])) {
    const mine = mineById.get(id);
    const latest = savedById.get(id);
    const original = baseById.get(id);
    if (!mine || !latest) {
      const remaining = (mine ?? latest)!;
      if (!original) {
        members.set(id, remaining);
      } else {
        const changed = editableFields.filter(field => remaining[field] !== original[field]);
        if (changed.length) {
          const key = id + ":presence";
          const keep = "Keep prompt · " + changed.map(field => `${fieldNames[field]} → ${remaining[field] || "(empty)"}`).join(" · ");
          differences.push({key, name:original.title || "Untitled prompt",
            yours:mine ? keep : "Remove prompt", saved:latest ? keep : "Remove prompt"});
          const chosen = choices[key] === "saved" ? latest : mine;
          if (chosen) members.set(id, chosen);
        }
      }
      continue;
    }
    const merged = { ...latest };
    for (const field of editableFields) {
      const myChange = mine[field] !== original?.[field];
      if (!myChange) continue;
      const key = `${id}:${field}`;
      const overlap = latest[field] !== original?.[field] && latest[field] !== mine[field];
      if (overlap) {
        differences.push({
          key, name: `${original?.title || latest.title || "Untitled"} · ${fieldNames[field]}`,
          yours: mine[field], saved: latest[field]
        });
      }
      if (!overlap || choices[key] !== "saved") Object.assign(merged, { [field]: mine[field] });
    }
    members.set(id, merged);
  }

  // Compare positions only for original prompts still present on both sides.
  // Adding or removing a prompt must not look like a reorder.
  const common = base.filter(p => mineById.has(p.id) && savedById.has(p.id)).map(p => p.id);
  const commonIds = new Set(common);
  const yourOrder = yours.map(p => p.id).filter(id => commonIds.has(id));
  const savedOrder = saved.map(p => p.id).filter(id => commonIds.has(id));
  const orderConflict = common.some((id, i) =>
    yourOrder[i] !== id && savedOrder[i] !== id && yourOrder[i] !== savedOrder[i]);

  // Keep additions and restored prompts next to their preceding common prompt.
  // For simultaneous inserts in the same gap, the saved draft comes first.
  const after = new Map<string, Prompt[]>();
  const placed = new Set(common);
  for (const side of [saved, yours]) {
    let anchor = "";
    for (const prompt of side) {
      if (commonIds.has(prompt.id)) { anchor = prompt.id; continue; }
      const merged = members.get(prompt.id);
      if (!merged || placed.has(prompt.id)) continue;
      if (!after.has(anchor)) after.set(anchor, []);
      after.get(anchor)!.push(merged);
      placed.add(prompt.id);
    }
  }
  function withAdditions(order: string[]) {
    const cards = [...(after.get("") ?? [])];
    for (const id of order) cards.push(members.get(id)!, ...(after.get(id) ?? []));
    return cards;
  }
  if (orderConflict) {
    const describe = (order: string[]) => withAdditions(order).map((p,i) => `${i + 1}. ${p.title || "Untitled"}`).join(" · ");
    differences.push({key:"order", name:"Card order", yours:describe(yourOrder), saved:describe(savedOrder)});
    return {draft:withAdditions(choices.order === "saved" ? savedOrder : yourOrder), differences};
  }
  const combined = common.map((id,i) => yourOrder[i] === id ? savedOrder[i] : yourOrder[i]);
  return {draft:withAdditions(combined), differences};
}
