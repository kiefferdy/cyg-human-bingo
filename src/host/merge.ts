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

function orderedIds(deck: Prompt[]) {
  return JSON.stringify(deck.map(prompt => prompt.id));
}

export function mergeDrafts(
  base: Prompt[], yours: Prompt[], saved: Prompt[], choices: Record<string, "yours" | "saved">
) {
  const differences: Difference[] = [];
  const baseOrder = orderedIds(base);
  const yourOrder = orderedIds(yours);
  const savedOrder = orderedIds(saved);
  const orderConflict = yourOrder !== baseOrder && savedOrder !== baseOrder && savedOrder !== yourOrder;
  if (orderConflict) {
    differences.push({
      key: "order", name: "Card order",
      yours: yours.map((p, i) => `${i + 1}. ${p.title || "Untitled"}`).join(" · "),
      saved: saved.map((p, i) => `${i + 1}. ${p.title || "Untitled"}`).join(" · ")
    });
  }
  const order = yourOrder === baseOrder || (orderConflict && choices.order === "saved") ? saved : yours;
  const mineById = new Map(yours.map(p => [p.id, p]));
  const savedById = new Map(saved.map(p => [p.id, p]));
  const baseById = new Map(base.map(p => [p.id, p]));
  const draft = order.map(card => {
    const mine = mineById.get(card.id);
    const latest = savedById.get(card.id);
    const original = baseById.get(card.id);
    if (!mine || !latest || !original) return { ...card };
    const merged = { ...latest };
    for (const field of editableFields) {
      const myChange = mine[field] !== original[field];
      if (!myChange) continue;
      const key = `${card.id}:${field}`;
      const overlap = latest[field] !== original[field] && latest[field] !== mine[field];
      if (overlap) {
        differences.push({
          key, name: `${original.title || "Untitled"} · ${fieldNames[field]}`,
          yours: mine[field], saved: latest[field]
        });
      }
      if (!overlap || choices[key] !== "saved") Object.assign(merged, { [field]: mine[field] });
    }
    return merged;
  });
  return { draft, differences };
}
