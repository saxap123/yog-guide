import { GEAR, RELIC, RUNE, STONE, type Rec } from "./data.ts";
import { esc, itemIcon, nameHtml, noData, val, zh } from "./ui.ts";

const ITEMS = {
  gear: { records: GEAR, label: "Gear" },
  relics: { records: RELIC, label: "Relic" },
  runes: { records: RUNE, label: "Rune" },
  stones: { records: STONE, label: "Black Stone" },
};

function itemFor(link: HTMLAnchorElement) {
  const match = /^#\/?(gear|relics|runes|stones)\/([^/]+)$/.exec(link.getAttribute("href") ?? "");
  if (!match) return;
  const { records, label } = ITEMS[match[1] as keyof typeof ITEMS];
  // Catalog IDs use ASCII letters, digits, hyphens and underscores.
  const item = records.get(match[2]);
  if (item) return { item, label };
}

function obtainSources(item: Rec): string {
  const groups = new Map<string, { detail: string; index: number }[]>();
  const sources: (string | null)[] = item.obtain ?? [];
  sources.forEach((source, index) => {
    if (!source) return;
    const [area, detail = ""] = source.split(/ - (.+)/, 2);
    const group = groups.get(area) ?? [];
    if (!group.some((entry) => entry.detail === detail)) group.push({ detail, index });
    groups.set(area, group);
  });
  if (!groups.size) {
    const missing = sources.findIndex((source) => !source);
    return noData(item, missing >= 0 ? `obtain[${missing}]` : "obtain");
  }
  const rows = [...groups].map(([area, group]) => {
    if (group.length === 1) return val(item, `obtain[${group[0].index}]`);
    const details = group.map((entry) => entry.detail).filter(Boolean);
    return `<strong>${esc(area)}</strong> · ${details.map(esc).join(", ")}`;
  });
  return `<ul>${rows.map((row) => `<li>${row}</li>`).join("")}</ul>`;
}

function effects(item: Rec): string {
  const setEffects: Rec[] = item.effects ?? [];
  if (setEffects.length) {
    return `<ul>${setEffects.map((effect, i) =>
      `<li><strong>${esc(effect.pieces)}-piece</strong> ${val(item, `effects[${i}].text`)}</li>`).join("")}</ul>`;
  }
  const skills: (string | null)[] = item.skills ?? [];
  if (skills.length) {
    return `<ul>${skills.map((_, i) => `<li>${val(item, `skills[${i}]`, { nl: true })}</li>`).join("")}</ul>`;
  }
  return val(item, "skill", { nl: true });
}

function previewHtml(item: Rec, label: string): string {
  const type = item.slot ?? item.type ?? label;
  return `
    <div class="item-preview-head">
      ${itemIcon(item, label, "lg")}
      <div>
        <div class="item-preview-name">${item.name ? nameHtml(item) : zh(item.name_zh)}</div>
        ${item.name ? zh(item.name_zh) : ""}
        <dl class="item-preview-facts">
          <div><dt>Type</dt><dd>${esc(type)}</dd></div>
          ${"quality" in item ? `<div><dt>Rarity</dt><dd>${val(item, "quality")}</dd></div>` : ""}
          ${"max_level" in item ? `<div><dt>Max level</dt><dd>${val(item, "max_level")}</dd></div>` : ""}
        </dl>
      </div>
    </div>
    <dl class="item-preview-body">
      <div><dt>${label === "Black Stone" ? "Set effects" : "Skill"}</dt><dd>${effects(item)}</dd></div>
      ${"obtain" in item ? `<div><dt>Obtain</dt><dd>${obtainSources(item)}</dd></div>` : ""}
    </dl>`;
}

/** Match item destinations so links added by any view get the same preview. */
export function initItemPreview() {
  const tip = document.getElementById("item-preview")!;
  let owner: HTMLAnchorElement | null = null;
  let closeTimer = 0;
  const describe = (link: HTMLAnchorElement, visible: boolean) => {
    const ids = (link.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((id) => id && id !== tip.id);
    if (visible) ids.push(tip.id);
    if (ids.length) link.setAttribute("aria-describedby", ids.join(" "));
    else link.removeAttribute("aria-describedby");
  };
  const hide = () => {
    window.clearTimeout(closeTimer);
    if (owner) describe(owner, false);
    owner = null;
    tip.hidden = true;
  };
  const place = () => {
    if (!owner) return;
    const gap = 6;
    const edge = 8;
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const anchor = owner.getBoundingClientRect();
    if (!owner.getClientRects().length || anchor.bottom <= 0 || anchor.top >= height) {
      hide();
      return;
    }
    const below = height - anchor.bottom - gap - edge;
    const above = anchor.top - gap - edge;
    const openAbove = tip.scrollHeight + 2 > below && above > below;
    tip.style.maxHeight = `${openAbove ? above : below}px`;
    tip.style.left = `${Math.max(edge, Math.min(anchor.left, width - tip.offsetWidth - edge))}px`;
    tip.style.top = `${openAbove ? anchor.top - gap - tip.offsetHeight : anchor.bottom + gap}px`;
  };
  const show = (link: HTMLAnchorElement) => {
    const match = itemFor(link);
    if (!match) return;
    window.clearTimeout(closeTimer);
    if (link === owner) return;
    hide();
    owner = link;
    // Keep the preview in the paper-doll popover's hover area when it belongs to a link there.
    const parent = link.closest("#pop") ?? document.body;
    if (tip.parentElement !== parent) parent.append(tip);
    tip.innerHTML = previewHtml(match.item, match.label);
    tip.querySelectorAll("[tabindex]").forEach((el) => el.removeAttribute("tabindex"));
    tip.hidden = false;
    tip.scrollTop = 0;
    describe(link, true);
    place();
  };
  const closeAfterPointerLeaves = () => {
    window.clearTimeout(closeTimer);
    closeTimer = window.setTimeout(() => {
      if (!owner?.matches(":hover, :focus-within") && !tip.matches(":hover")) hide();
    }, 160);
  };
  const linkAt = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;

  document.addEventListener("pointerover", (event) => {
    if (event.pointerType === "touch") return;
    const link = linkAt(event.target);
    if (link && link !== linkAt(event.relatedTarget)) show(link);
  });
  document.addEventListener("pointerout", (event) => {
    if (event.pointerType !== "touch" && owner && linkAt(event.target) === owner && linkAt(event.relatedTarget) !== owner) {
      closeAfterPointerLeaves();
    }
  });
  tip.addEventListener("pointerenter", () => window.clearTimeout(closeTimer));
  tip.addEventListener("pointerleave", closeAfterPointerLeaves);
  document.addEventListener("focusin", (event) => {
    if (!(event.target instanceof Element) || !event.target.matches(":focus-visible")) return;
    const link = linkAt(event.target);
    if (link && link !== linkAt(event.relatedTarget)) show(link);
  });
  document.addEventListener("focusout", (event) => {
    if (owner && linkAt(event.target) === owner && linkAt(event.relatedTarget) !== owner) {
      if (!owner.matches(":hover") && !tip.matches(":hover")) hide();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && owner) {
      event.preventDefault();
      hide();
    }
  });
  window.addEventListener("scroll", (event) => {
    if (event.target !== tip) place();
  }, true);
  window.addEventListener("resize", place);
  window.addEventListener("hashchange", hide);
}
