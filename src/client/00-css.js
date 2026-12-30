/**
 * The panel's stylesheet.
 *
 * Rendered as a React element inside the panel so unmounting removes it, and every
 * colour comes from a `--dsw-alias-*` theme token with a neutral fallback, so light
 * and dark follow the host instead of being pinned here.
 */
const DW_CSS = `
.dw-root {
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  padding-top: var(--dsh-frame-top-clearance, 0px);
  background: var(--dsw-alias-bg-base, #1b1d21);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font-size: 13px;
  line-height: 1.45;
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif);
  overflow: hidden;
}
.dw-root *, .dw-root *::before, .dw-root *::after { box-sizing: border-box; }
.dw-root button { font: inherit; color: inherit; }

.dw-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 38px;
  flex: 0 0 auto;
  padding: 0 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2c2f36);
  background: var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-layer-1, #22242a));
}
.dw-toolbar-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
}
.dw-toolbar-project {
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dw-toolbar-path {
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-size: 11.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  direction: rtl;
  text-align: left;
}
.dw-spacer { flex: 1 1 auto; }

.dw-project { position: relative; display: inline-flex; align-items: center; min-width: 0; }
.dw-project-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 280px;
  height: 24px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-weight: 600;
  cursor: pointer;
}
.dw-project-btn:hover { background: var(--dsw-alias-bg-overlay, #2f333b); border-color: var(--dsw-alias-border-l1, #31353d); }
.dw-project-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dw-project-caret { opacity: .7; font-size: 10px; }
.dw-project-menu {
  position: absolute;
  top: 28px;
  left: 0;
  z-index: 40;
  min-width: 320px;
  max-width: 480px;
  max-height: 320px;
  overflow: auto;
  padding: 4px;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, #262930);
  box-shadow: 0 10px 30px rgba(0, 0, 0, .45);
}
.dw-project-sep {
  height: 1px;
  margin: 3px 4px;
  background: var(--dsw-alias-border-l1, #2c2f36);
}
.dw-project-row {
  display: flex;
  flex-direction: column;
  gap: 1px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.dw-project-row:hover { background: var(--dsw-alias-bg-overlay, #2f333b); }
.dw-project-row.active { background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 18%, transparent); }
.dw-project-row-title { font-size: 12.5px; }
.dw-project-row-path { font-size: 11px; color: var(--dsw-alias-label-secondary, #8b919d); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dw-resizer { flex: 0 0 5px; align-self: stretch; cursor: col-resize; background: transparent; }
.dw-resizer:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 45%, transparent); }

.dw-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  /* The host's own controls round to 12px (text) and 8px (icon); 6px read as a
     different family from every other button in the window. */
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-2, #262930);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  cursor: pointer;
  white-space: nowrap;
  font-size: 12px;
}
.dw-btn:hover { background: var(--dsw-alias-bg-overlay, #2f333b); border-color: var(--dsw-alias-border-l2, #3d424b); }
.dw-btn:disabled { opacity: .5; cursor: default; }
.dw-btn-accent {
  border-color: transparent;
  background: var(--dsw-alias-brand-primary, #4b8bf5);
  /* The brand fill is ink in the light palette and near-white in the dark one, so
     the label has to follow the host's inverted-label token instead of staying white. */
  color: var(--dsw-alias-label-primary-inverted, #0f1115);
  font-weight: 500;
}
/*
 * The panel and the sidebar-foot action each inject this stylesheet, so the second
 * copy's plain .dw-btn color rule would otherwise override the first copy's accent
 * label and paint white text on the brand fill. The extra class keeps the inverted
 * label winning wherever the rules land.
 */
.dw-btn.dw-btn-accent { color: var(--dsw-alias-label-primary-inverted, #fff); }
.dw-btn-accent:hover { filter: brightness(1.08); background: var(--dsw-alias-brand-primary, #4b8bf5); }
.dw-btn-icon { width: 26px; padding: 0; justify-content: center; border-radius: 8px; }
/* 结果工具栏上处于开启状态的切换按钮（例如「转置」）。 */
.dw-btn[aria-pressed="true"],
.dw-btn[aria-pressed="true"]:hover {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 55%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 20%, transparent);
  color: var(--dsw-alias-label-primary, #e6e8ec);
}
/*
 * The sidebar-foot action. DSH owns the selected-panel chrome and expects an
 * occupant to bring hover chrome only, so the rest state stays transparent —
 * a filled button down here reads as a permanently selected row. The highlight
 * is reserved for the data window actually being the open panel.
 */
.dw-foot-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 26px;
  min-width: 26px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #98a0ad);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition: background 90ms ease, color 90ms ease;
}
.dw-foot-btn:hover,
.dw-foot-btn.on {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .12));
  color: var(--dsw-alias-label-primary, #e6e8ec);
}
.dw-foot-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, #4b8bf5);
  outline-offset: -2px;
}
.dw-select {
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2, #262930);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font: inherit;
  font-size: 12px;
  max-width: 150px;
}

.dw-body { display: flex; flex: 1 1 auto; min-height: 0; }

.dw-side {
  display: flex;
  flex-direction: column;
  width: var(--dw-side-width, 268px);
  flex: 0 0 auto;
  min-width: 0;
  border-right: 1px solid var(--dsw-alias-border-l1, #2c2f36);
  background: var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-layer-1, #22242a));
}
.dw-side-head .dw-btn {
  width: 22px;
  height: 22px;
  padding: 0;
  justify-content: center;
  border-color: transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8b919d);
}
.dw-side-head .dw-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .12));
  color: var(--dsw-alias-label-primary, #e6e8ec);
}
.dw-side-head {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  flex: 0 0 auto;
  padding: 0 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2c2f36);
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-size: 11px;
  letter-spacing: .04em;
  text-transform: uppercase;
}
/* The resource manager's tabs: the configured tree and the saved statements. */
.dw-tree-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
  padding: 4px 6px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2c2f36);
}
.dw-tree-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 8px;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 6px 6px 0 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8b919d);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
  white-space: nowrap;
}
.dw-tree-tab:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .12)); color: var(--dsw-alias-label-primary, #e6e8ec); }
.dw-tree-tab.on {
  color: var(--dsw-alias-label-primary, #e6e8ec);
  border-bottom-color: var(--dsw-alias-brand-primary, #4b8bf5);
}
.dw-tree-tab-count {
  min-width: 14px;
  padding: 0 4px;
  border-radius: 7px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .12));
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-size: 10px;
  line-height: 14px;
  text-align: center;
}
.dw-tree-tabs .dw-btn {
  width: 22px;
  height: 22px;
  padding: 0;
  justify-content: center;
  border-color: transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8b919d);
}
.dw-tree-tabs .dw-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .12));
  color: var(--dsw-alias-label-primary, #e6e8ec);
}
.dw-tree { flex: 1 1 auto; overflow: auto; padding: 4px 0 12px; }
.dw-node {
  display: flex;
  align-items: center;
  gap: 5px;
  height: var(--dw-row-height, 23px);
  padding: 0 8px 0 0;
  cursor: pointer;
  white-space: nowrap;
  color: var(--dsw-alias-label-primary, #e6e8ec);
  user-select: none;
}
.dw-node:hover { background: var(--dsw-alias-bg-overlay, #2b2f37); }
.dw-node-selected { background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 22%, transparent); }
.dw-node-selected:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 30%, transparent); }
.dw-node-twisty {
  width: 14px;
  height: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  color: var(--dsw-alias-label-secondary, #8b919d);
}
.dw-node-twisty-empty { visibility: hidden; }
.dw-node-icon { flex: 0 0 auto; display: inline-flex; color: var(--dsw-alias-label-secondary, #8b919d); }
.dw-node-label { flex: 1 1 auto; min-width: 26px; overflow: hidden; text-overflow: ellipsis; font-size: var(--dw-tree-font-size, 12.5px); }
.dw-node-detail {
  flex: 0 0 auto;
  max-width: 45%;
  padding-left: 8px;
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-size: var(--dw-tree-detail-font-size, 11px);
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 0 1 auto;
}
.dw-node-env .dw-node-label { font-weight: 600; }
.dw-node-column .dw-node-label { font-size: var(--dw-tree-column-font-size, 12px); }
.dw-node-column { height: var(--dw-column-row-height, 21px); }
.dw-node-more .dw-node-label { color: var(--dsw-alias-label-secondary, #8b919d); font-style: italic; }
.dw-node-error .dw-node-label { color: var(--dsw-alias-state-error-primary, #ef6b6b); }
.dw-node-more {
  margin-left: auto;
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8b919d);
  cursor: pointer;
  opacity: .55;
}
.dw-node:hover .dw-node-more { opacity: 1; }
.dw-node-more:hover { background: var(--dsw-alias-bg-layer-2, #33373f); color: var(--dsw-alias-label-primary, #e6e8ec); }
.dw-node-retry .dw-node-label { color: var(--dsw-alias-state-warn-primary, #d9a23c); }
.dw-badge {
  margin-left: 6px;
  padding: 0 5px;
  height: 16px;
  line-height: 16px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, #2b2f37);
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-size: 10.5px;
}

.dw-main { flex: 1 1 auto; display: flex; flex-direction: column; min-width: 0; min-height: 0; }

.dw-tabs {
  display: flex;
  align-items: stretch;
  height: 46px;
  flex: 0 0 auto;
  overflow-x: auto;
  overflow-y: hidden;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2c2f36);
  background: var(--dsw-alias-bg-layer-1, #22242a);
  scrollbar-width: thin;
}
/* 两行一个标签：上面环境、下面对象，顶边那 2px 是环境色（--dw-tab-accent
   由标签内联给出；没有环境的工作台退回中性的品牌色）。 */
.dw-tab {
  --dw-tab-accent: var(--dsw-alias-brand-primary, #4b8bf5);
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 6px 0 10px;
  border: none;
  border-right: 1px solid var(--dsw-alias-border-l1, #2c2f36);
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8b919d);
  cursor: pointer;
  font-size: 12px;
  white-space: nowrap;
  max-width: 220px;
  box-shadow: inset 0 2px 0 color-mix(in srgb, var(--dw-tab-accent) 42%, transparent);
}
.dw-tab:hover { background: var(--dsw-alias-bg-overlay, #2b2f37); color: var(--dsw-alias-label-primary, #e6e8ec); }
.dw-tab-active {
  color: var(--dsw-alias-label-primary, #e6e8ec);
  background: color-mix(in srgb, var(--dw-tab-accent) 12%, var(--dsw-alias-bg-base, #1b1d21));
  box-shadow: inset 0 2px 0 var(--dw-tab-accent);
}
.dw-tab-text {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 1px;
  min-width: 0;
}
.dw-tab-env {
  overflow: hidden;
  font-size: 9.5px;
  font-weight: 600;
  line-height: 11px;
  letter-spacing: .02em;
  color: var(--dw-tab-accent);
  text-overflow: ellipsis;
}
.dw-tab-label {
  overflow: hidden;
  font-size: 12.5px;
  line-height: 15px;
  text-overflow: ellipsis;
}
.dw-tab-close {
  width: 15px;
  height: 15px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 3px;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: .6;
  padding: 0;
}
.dw-tab-close:hover { background: var(--dsw-alias-bg-layer-2, #33373f); opacity: 1; }

.dw-editor-wrap {
  display: flex;
  flex-direction: column;
  flex: 0 0 auto;
  height: var(--dw-editor-height, 168px);
  min-height: 88px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2c2f36);
}
.dw-editor-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 30px;
  flex: 0 0 auto;
  padding: 0 8px 0 10px;
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-size: 11.5px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2c2f36);
  background: var(--dsw-alias-bg-layer-1, #22242a);
}
.dw-editor {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  background: var(--dsw-alias-bg-base, #1b1d21);
}
.dw-gutter {
  flex: 0 0 auto;
  /* The gutter is one string with newlines: without white-space pre it collapses. */
  white-space: pre;
  padding: 6px 6px 6px 10px;
  text-align: right;
  color: var(--dsw-alias-label-secondary, #6b7280);
  font-family: var(--dw-font-mono, var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace));
  font-size: var(--dw-gutter-font-size, 12px);
  line-height: var(--dw-code-line-height, 19px);
  user-select: none;
  overflow: hidden;
  opacity: .75;
}
.dw-code {
  flex: 1 1 auto;
  min-width: 0;
  padding: 6px 10px;
  border: none;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font-family: var(--dw-font-mono, var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace));
  font-size: var(--dw-code-font-size, 12.5px);
  line-height: var(--dw-code-line-height, 19px);
  white-space: pre;
  overflow: auto;
  tab-size: 2;
}
.dw-code::placeholder { color: var(--dsw-alias-label-secondary, #6b7280); }

/* SQL highlighting: the textarea stays the input surface; a pre behind it paints
   the same text with token colours. Both must use identical metrics. */
.dw-code-wrap { position: relative; flex: 1 1 auto; min-width: 0; display: flex; }
.dw-code-wrap .dw-code { position: relative; z-index: 1; color: transparent; caret-color: var(--dsw-alias-label-primary, #e6e8ec); background: transparent; }
.dw-code-wrap .dw-code::placeholder { color: var(--dsw-alias-label-secondary, #6b7280); }
.dw-code-highlight {
  position: absolute;
  inset: 0;
  margin: 0;
  padding: 6px 10px;
  overflow: hidden;
  white-space: pre;
  pointer-events: none;
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font-family: var(--dw-font-mono, var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace));
  font-size: var(--dw-code-font-size, 12.5px);
  line-height: var(--dw-code-line-height, 19px);
  tab-size: 2;
}
/*
 * The SQL palette gives the language its own colours: system words carry a colour
 * (keywords orange, types blue, functions light blue, constants purple) while table
 * and column identifiers stay in the normal label colour, so a statement separates
 * "the language" from "the user's names" at a glance.
 */
.dw-tok-keyword { color: #cf8e6d; font-weight: 600; }
.dw-tok-type { color: #6d9df1; }
.dw-tok-function { color: #56a8f5; }
.dw-tok-string { color: #6aab73; }
.dw-tok-number { color: #2aacb8; }
.dw-tok-comment { color: #7a7e85; font-style: italic; }
.dw-tok-literal { color: #c77dbb; }
.dw-tok-variable { color: #b58cd9; }
.dw-tok-operator { color: #b3b8c2; }
.dw-tok-punct { color: var(--dsw-alias-label-secondary, #8b919d); }
.dw-tok-identifier { color: var(--dsw-alias-label-primary, #e6e8ec); }
.dw-complete {
  position: absolute;
  z-index: 60;
  min-width: 260px;
  max-width: 440px;
  max-height: 240px;
  overflow: auto;
  padding: 4px;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, #262930);
  box-shadow: 0 12px 28px rgba(0, 0, 0, .45);
}
.dw-complete-row { display: flex; align-items: center; gap: 8px; padding: 4px 8px; border-radius: 6px; cursor: pointer; }
.dw-complete-row:hover, .dw-complete-row.active { background: var(--dsw-alias-bg-overlay, #2f333b); }
.dw-complete-row.active { outline: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 55%, transparent); }
.dw-complete-label { flex: 1 1 auto; font-family: var(--dw-font-mono, var(--ds-font-family-code, ui-monospace, Menlo, monospace)); font-size: 12px; }
.dw-complete-detail { flex: 0 1 auto; max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-secondary, #8b919d); font-size: 10.5px; }
.dw-complete-kind { flex: 0 0 auto; color: var(--dsw-alias-label-secondary, #8b919d); font-size: 10px; opacity: .8; }
.dw-complete-empty {
  padding: 6px 9px;
  max-width: 300px;
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-size: 11.5px;
  line-height: 1.55;
}
/* The at-sign index: statements, so a little wider than the column list. */
.dw-mention { min-width: 280px; max-width: 420px; }
.dw-fav-sql {
  margin: 0;
  max-height: 170px;
  overflow: auto;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2, #262930);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font-family: var(--ds-font-family-code, ui-monospace, Menlo, monospace);
  font-size: 11.5px;
  line-height: 1.55;
  white-space: pre;
}
.dw-fav-dialog { width: min(620px, 100%); }
.dw-fav-split { display: flex; gap: 10px; }
.dw-fav-split .dw-form-row { flex: 1 1 0; min-width: 0; }

.dw-drag {
  height: 5px;
  flex: 0 0 auto;
  cursor: row-resize;
  background: transparent;
  border: none;
  padding: 0;
}
.dw-drag:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 40%, transparent); }
.dw-result { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; }
.dw-result-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 28px;
  flex: 0 0 auto;
  padding: 0 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2c2f36);
  background: var(--dsw-alias-bg-layer-1, #22242a);
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-size: 11.5px;
}
.dw-result-body { flex: 1 1 auto; overflow: auto; min-height: 0; }
.dw-grid { border-collapse: separate; border-spacing: 0; font-size: 12px; width: max-content; min-width: 100%; }
.dw-grid th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--dsw-alias-bg-layer-2, #262930);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font-weight: 600;
  text-align: left;
  padding: 4px 10px;
  white-space: nowrap;
  border-bottom: 1px solid var(--dsw-alias-border-l2, #3d424b);
  border-right: 1px solid var(--dsw-alias-border-l1, #2c2f36);
  font-size: 11.5px;
}
.dw-grid th .dw-th-type {
  display: block;
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-weight: 400;
  font-size: 10px;
}
.dw-grid td {
  padding: 2px 10px;
  height: 24px;
  line-height: 18px;
  /* One fixed line per row: long values are clipped, the detail dialog shows all. */
  white-space: nowrap;
  max-width: 360px;
  overflow: hidden;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #23262c);
  border-right: 1px solid var(--dsw-alias-border-l1, #23262c);
  vertical-align: middle;
}
.dw-grid tbody tr:nth-child(even) td { background: color-mix(in srgb, var(--dsw-alias-bg-layer-1, #22242a) 55%, transparent); }
.dw-grid tbody tr:hover td { background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 12%, transparent); }
.dw-grid .dw-cell-null { color: var(--dsw-alias-label-secondary, #6b7280); font-style: italic; }
.dw-grid .dw-rownum {
  position: sticky;
  left: 0;
  z-index: 1;
  background: var(--dsw-alias-bg-layer-2, #262930);
  color: var(--dsw-alias-label-secondary, #8b919d);
  text-align: right;
  font-variant-numeric: tabular-nums;
  min-width: 46px;
}
.dw-grid thead th.dw-rownum { z-index: 3; }
/* 转置视图：第一列是原结果列名，表头是原结果行号。 */
.dw-grid .dw-transpose-label {
  text-align: left;
  min-width: 150px;
  max-width: 320px;
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font-weight: 600;
  font-variant-numeric: normal;
}
.dw-grid .dw-transpose-label .dw-th-type {
  display: block;
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-weight: 400;
  font-size: 10px;
}
.dw-grid .dw-transpose-col { min-width: 56px; font-variant-numeric: tabular-nums; }

.dw-empty {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px;
  color: var(--dsw-alias-label-secondary, #8b919d);
  text-align: center;
}
.dw-empty-title { font-size: 14px; color: var(--dsw-alias-label-primary, #e6e8ec); font-weight: 600; }
.dw-empty-hint { max-width: 560px; font-size: 12px; line-height: 1.7; }
.dw-code-block {
  max-width: 640px;
  max-height: 180px;
  overflow: auto;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  background: var(--dsw-alias-bg-layer-1, #22242a);
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-family: var(--dw-font-mono, var(--ds-font-family-code, ui-monospace, Menlo, monospace));
  font-size: 11px;
  text-align: left;
  white-space: pre-wrap;
  word-break: break-all;
}
.dw-error-text {
  color: var(--dsw-alias-state-error-primary, #ef6b6b);
  font-family: var(--dw-font-mono, var(--ds-font-family-code, ui-monospace, Menlo, monospace));
  font-size: 11.5px;
  white-space: pre-wrap;
  word-break: break-word;
}

.dw-ddl { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; }
.dw-ddl-body { flex: 1 1 auto; overflow: auto; margin: 0; padding: 10px 14px; }
.dw-ddl-body code {
  font-family: var(--dw-font-mono, var(--ds-font-family-code, ui-monospace, Menlo, monospace));
  font-size: var(--dw-code-font-size, 12px);
  line-height: 1.65;
  white-space: pre;
  color: var(--dsw-alias-label-primary, #e6e8ec);
}

.dw-log {
  flex: 0 0 auto;
  height: var(--dw-log-height, 132px);
  transition: height 120ms ease;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--dsw-alias-border-l1, #2c2f36);
  background: var(--dsw-alias-bg-layer-1, #22242a);
}
.dw-log-collapsed { height: 26px; }
.dw-rot-down { transform: rotate(90deg); }
.dw-log-collapsed .dw-log-body { display: none; }
.dw-log-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
  letter-spacing: inherit;
  text-transform: inherit;
  padding: 0;
}
.dw-log-toggle:hover { color: var(--dsw-alias-label-primary, #e6e8ec); }
.dw-log-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 26px;
  flex: 0 0 auto;
  padding: 0 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2c2f36);
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-size: 11px;
  letter-spacing: .03em;
  text-transform: uppercase;
}
.dw-log-body {
  flex: 1 1 auto;
  overflow: auto;
  padding: 4px 10px 8px;
  font-family: var(--dw-font-mono, var(--ds-font-family-code, ui-monospace, Menlo, monospace));
  font-size: 11.5px;
  line-height: 1.7;
}
.dw-log-line { white-space: pre-wrap; word-break: break-word; color: var(--dsw-alias-label-secondary, #8b919d); }
.dw-log-line b { color: var(--dsw-alias-label-primary, #e6e8ec); font-weight: 600; }
.dw-log-error { color: var(--dsw-alias-state-error-primary, #ef6b6b); }
.dw-log-ok { color: var(--dsw-alias-state-success-primary, #46b980); }
.dw-log-warn { color: var(--dsw-alias-state-warn-primary, #d9a23c); }

/* Environment properties: a label column and a value column, aligned. */
.dw-env-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dw-env-info-row {
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr);
  gap: 10px;
  padding: 5px 2px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2f333b);
  font-size: 12.5px;
  line-height: 1.55;
}
.dw-env-info-row:last-child { border-bottom: none; }
.dw-env-info-label { color: var(--dsw-alias-label-secondary, #8b919d); }
.dw-env-info-value {
  color: var(--dsw-alias-label-primary, #e6e8ec);
  overflow-wrap: anywhere;
  user-select: text;
}

.dw-menu {
  position: fixed;
  z-index: 40;
  min-width: 190px;
  padding: 4px;
  border-radius: 10px;
  /* Same surface and hairline DSH's own menus use, so a context menu opened over the
     panel reads as one family with the menus opened over the host UI. */
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .12));
  background: var(--dsw-specific-menu, var(--dsw-alias-bg-layer-2, #ffffff));
  box-shadow: var(--dsw-elevation-prominent, 0 0 0 .5px rgba(0, 0, 0, .16), 0 3px 8px 0 rgba(0, 0, 0, .04));
}
.dw-tabmenu-backdrop {
  position: fixed;
  inset: 0;
  z-index: 70;
  background: transparent;
}
/* The tab menu mirrors the code workspace's menu (icons + labels, IDEA-like). */
.dw-tabmenu {
  position: fixed;
  overflow-y: auto;
  overscroll-behavior: contain;
  min-width: 232px;
  padding: 4px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, .08));
  border-radius: 10px;
  /* The same surface, hairline and elevation as the tree menu, so the two context
     menus are one family with DSH's own. */
  background: var(--dsw-specific-menu, var(--dsw-alias-bg-layer-2, #ffffff));
  backdrop-filter: var(--dsw-menu-backdrop-filter, none);
  box-shadow:
    0 0 0 0.5px rgba(0, 0, 0, .04),
    0 3px 8px 0 rgba(0, 0, 0, .04),
    0 0px 20px 0 rgba(0, 0, 0, .05);
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dw-tabmenu-item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  height: 27px;
  padding: 0 9px;
  border: 0;
  border-radius: var(--dsw-radius-sm, 7px);
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 12.5px;
  line-height: 27px;
  text-align: left;
  cursor: default;
}
.dw-tabmenu-item:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 22%, transparent); }
.dw-tabmenu-item:disabled { opacity: .45; }
.dw-tabmenu-item:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4a7dff));
}
.dw-tabmenu-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 14px;
  color: var(--dsw-alias-label-secondary, inherit);
}
.dw-tabmenu-label { flex: 1 1 auto; }
.dw-tabmenu-sep {
  height: 0.5px;
  margin: 5px 8px;
  background: var(--dsw-alias-border-l1, rgba(255, 255, 255, .08));
}
.dw-menu-note {
  padding: 4px 8px 5px;
  color: var(--dsw-alias-label-secondary, #6b7280);
  font-size: 11px;
}
.dw-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-primary, #0f1115);
  cursor: pointer;
  font-size: 12px;
  text-align: left;
}
/* The hover tint is the tree's own selection tint, so picking an item from the
   menu looks like selecting a row — the same brand-coloured wash. */
.dw-menu-item:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 22%, transparent); }
.dw-menu-item:disabled { opacity: .45; cursor: default; }
.dw-menu-item:disabled:hover { background: transparent; }
.dw-menu-shortcut { margin-left: auto; color: var(--dsw-alias-label-secondary, #6b7280); font-size: 11px; }
.dw-backdrop { position: fixed; inset: 0; z-index: 39; }
.dw-splitter {
  width: 5px;
  flex: 0 0 auto;
  cursor: col-resize;
  background: transparent;
  border: none;
  padding: 0;
}
.dw-splitter:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 40%, transparent); }
.dw-spin { animation: dw-spin 900ms linear infinite; }
@keyframes dw-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

/* The plugin's settings page: rows separated by hairlines, controls on the right. */
.dw-settings { display: flex; flex-direction: column; gap: 0; max-width: 760px; }
/* 设置页外框：右上角版本块，下面是两列。 */
.dw-settings-wrap { display: flex; flex-direction: column; gap: 10px; max-width: 760px; }
.dw-settings-topbar { display: flex; align-items: center; justify-content: flex-end; min-height: 26px; }
.dw-settings-version { display: flex; align-items: center; gap: 8px; }
.dw-settings-version-current {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-variant-numeric: tabular-nums;
}
.dw-settings-version-state { font-size: 12px; color: var(--dsw-alias-label-tertiary, #8b93a1); }
.dw-settings-version-state.new { color: var(--dsw-alias-state-success-primary, #2fa79a); }
.dw-settings-version-state.failed { color: var(--dsw-alias-state-error-primary, #d9534f); }
/* 设置页两列（版面参考 dsh-ide-window）：左列分区，右列只画当前分区。 */
.dw-settings-split { flex-direction: row; align-items: flex-start; gap: 18px; max-width: 760px; }
.dw-settings-nav { flex: 0 0 148px; display: flex; flex-direction: column; gap: 2px; padding: 2px 0; }
.dw-settings-nav-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8b919d);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
/* 选中态用 DSH 左侧导航自己的颜色；浅色主题里 bg-layer-* 都是白色，看不出来。 */
.dw-settings-nav-item:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .10)); }
.dw-settings-nav-item.on {
  background: var(--dsw-specific-sidebar-nav-item-active, rgba(127, 127, 127, .16));
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font-weight: 600;
}
.dw-settings-nav-item:focus-visible {
  outline: 1.5px solid var(--dsw-alias-brand-primary, #4b8bf5);
  outline-offset: -1.5px;
}
.dw-settings-pane { flex: 1 1 auto; min-width: 260px; }
.dw-settings-pane-body { display: flex; flex-direction: column; gap: 2px; }
.dw-settings-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 12px 0;
  border-top: 0.5px solid var(--dsw-alias-border-l1, #2c2f36);
}
.dw-settings-pane-body .dw-settings-item:first-child { border-top: 0; padding-top: 0; }
.dw-settings-intro { margin: 0 0 4px; color: var(--dsw-alias-label-secondary, #8b919d); font-size: 11.5px; line-height: 1.6; }
.dw-settings-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.dw-settings-label { color: var(--dsw-alias-label-primary, #e6e8ec); font-size: 12.5px; }
.dw-settings-desc { color: var(--dsw-alias-label-secondary, #8b919d); font-size: 11.5px; line-height: 1.6; }
.dw-settings-select {
  height: 28px;
  min-width: 150px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  background: var(--dsw-alias-bg-layer-2, #262930);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font: inherit;
  font-size: 12px;
  outline: none;
}
.dw-settings-check { width: 16px; height: 16px; accent-color: var(--dsw-alias-brand-primary, #4b8bf5); }
.dw-settings-key {
  padding: 3px 9px;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2, #262930);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font-family: var(--ds-font-family-code, ui-monospace, Menlo, monospace);
  font-size: 11.5px;
  white-space: nowrap;
}
.dw-settings-path {
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-family: var(--ds-font-family-code, ui-monospace, Menlo, monospace);
  font-size: 11px;
  word-break: break-all;
}
.dw-count { display: flex; align-items: center; gap: 5px; }
.dw-count-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: 5px;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.dw-count-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-overlay, #2f333b); }
.dw-count-btn:disabled { opacity: .45; cursor: default; }
.dw-count-value { font-size: 11px; color: var(--dsw-alias-label-secondary, #8b919d); font-variant-numeric: tabular-nums; }

.dw-log-sql { font-family: var(--ds-font-family-code, ui-monospace, Menlo, monospace); font-size: 11px; color: var(--dsw-alias-label-primary, #e6e8ec); }
.dw-log-tag {
  display: inline-block;
  margin-right: 6px;
  padding: 0 4px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 22%, transparent);
  color: var(--dsw-alias-brand-primary, #4b8bf5);
  font-family: inherit;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: .4px;
}

.dw-settings-value { color: var(--dsw-alias-label-secondary, #8b919d); font-size: 12px; }
.dw-settings-shortcut-actions { display: flex; align-items: center; gap: 6px; }
.dw-settings-key-live { border-color: var(--dsw-alias-brand-primary, #4b8bf5); color: var(--dsw-alias-brand-primary, #4b8bf5); }
.dw-settings-warn { color: var(--dsw-alias-state-warning-primary, #d9a13b); font-size: 11px; }

/* --- The AI fallback dialog ------------------------------------------------ */
/* --- The column-header card --------------------------------------------- */
/*
 * Drawn by the grid itself rather than by the browser: a native tooltip waits
 * about a second before it appears and cannot be coloured, and this one has to
 * show the column's comment at once, in the window's own palette.
 */
.dw-tip {
  position: fixed;
  z-index: 70;
  max-width: 320px;
  padding: 7px 10px;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  border-radius: 8px;
  background: var(--dsw-alias-bg-overlay, #2f333b);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  box-shadow: 0 10px 28px rgba(0, 0, 0, .38);
  font-size: 11.5px;
  line-height: 1.5;
  pointer-events: none;
}
.dw-tip-name { font-weight: 600; }
.dw-tip-type { color: var(--dsw-alias-label-secondary, #8b919d); }
.dw-tip-comment { margin-top: 3px; word-break: break-word; white-space: pre-wrap; }
.dw-tip-comment-empty { color: var(--dsw-alias-label-secondary, #8b919d); }
/* 靠近窗口底部时卡片挂在行上方，以行顶为底边向上展开。 */
.dw-tip-above { transform: translateY(-100%); }

/* A failure that must not be missed: above the dialog, readable for a few seconds. */
.dw-toast {
  position: fixed;
  top: 18px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2147483000;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  max-width: min(640px, calc(100vw - 32px));
  padding: 10px 14px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-state-error-primary, #e5484d);
  background: var(--dsw-alias-bg-layer-1, #1c1f26);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font-size: 12.5px;
  line-height: 1.5;
  box-shadow: 0 10px 30px rgba(0, 0, 0, .35);
  cursor: pointer;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.dw-modal {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(10, 12, 16, .42);
  /*
   * The sheet lives on document.body so no docked window can cover it, which means
   * the panel's base typography has to be restated here: inheriting from <body>
   * would draw every dialog at 16px instead of the panel's 13px.
   */
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif);
  font-size: 13px;
  line-height: 1.45;
}
/* 从 DSH 设置页里打开的对话框：设置弹层是 z-index 1000，不抬高就会被盖住。 */
.dw-modal.dw-modal-elevated { z-index: 1100; }
.dw-modal *, .dw-modal *::before, .dw-modal *::after { box-sizing: border-box; }
.dw-modal button { font: inherit; color: inherit; }
.dw-modal-card {
  display: flex;
  flex-direction: column;
  width: min(560px, 100%);
  max-height: min(72vh, 640px);
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1, #1f2228);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  box-shadow: 0 24px 60px rgba(0, 0, 0, .38);
}
.dw-modal-title {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 14px 16px 10px;
  font-size: 13px;
  font-weight: 600;
}
.dw-modal-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 0 16px 12px; }
.dw-modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px 14px;
  border-top: 1px solid var(--dsw-alias-border-l1, #31353d);
}
/*
 * An anchored dialog hangs from the click that opened it (Cmd-click on a table
 * name in the editor): the sheet stops centring and the card places itself.
 */
.dw-modal-anchored { align-items: flex-start; justify-content: flex-start; padding: 0; }
.dw-modal-anchored .dw-modal-card { position: absolute; }

/*
 * A dialog's footer button is the host's confirm-dialog button: 36px tall on a
 * 12px radius, a ghost secondary and a filled primary carrying the inverted ink.
 * Everything else in the window stays compact, but a dialog is the one place the
 * user compares against the windows the shell itself opens.
 */
.dw-modal-foot .dw-btn {
  height: 36px;
  padding: 0 14px;
  border-color: transparent;
  background: transparent;
  color: var(--dsw-alias-label-primary, #f9fafb);
  font-size: 14px;
  font-weight: 400;
}
.dw-modal-foot .dw-btn:hover { background: rgba(255, 255, 255, .08); border-color: transparent; }
.dw-modal-foot .dw-btn:disabled { background: transparent; }
.dw-modal-foot .dw-btn.dw-btn-accent {
  padding: 0 16px;
  background: var(--dsw-alias-brand-primary, #f9fafb);
  color: var(--dsw-alias-label-primary-inverted, #0f1115);
  font-weight: 500;
}
.dw-modal-foot .dw-btn.dw-btn-accent:hover {
  background: var(--dsw-alias-brand-primary, #f9fafb);
  filter: brightness(.94);
}
.dw-ai-pick { display: flex; flex-direction: column; gap: 8px; }
.dw-ai-label { font-size: 12px; color: var(--dsw-alias-label-secondary, #8b919d); }
.dw-ai-list { display: flex; flex-direction: column; gap: 10px; }
.dw-ai-group { display: flex; flex-direction: column; gap: 3px; }
.dw-ai-group-title {
  font-size: 11px;
  letter-spacing: .3px;
  text-transform: uppercase;
  color: var(--dsw-alias-label-secondary, #8b919d);
  padding: 2px 2px 4px;
}
.dw-ai-model {
  display: flex;
  flex-direction: column;
  gap: 1px;
  width: 100%;
  padding: 7px 10px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dw-ai-model:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .12)); }
.dw-ai-model.on {
  border-color: var(--dsw-alias-brand-primary, #4b8bf5);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4b8bf5) 12%, transparent);
}
.dw-ai-model-name { font-size: 12.5px; }
.dw-ai-model-desc { font-size: 11px; color: var(--dsw-alias-label-secondary, #8b919d); }
.dw-ai-model-tag {
  margin-left: 6px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .12));
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-size: 10px;
  vertical-align: 1px;
}
.dw-ai-note { font-size: 11.5px; line-height: 1.5; color: var(--dsw-alias-label-secondary, #8b919d); }
.dw-ai-warn { color: var(--dsw-alias-state-warning-primary, #d9a13b); }
.dw-ai-ok { color: var(--dsw-alias-state-success-primary, #4fbf7b); font-size: 12.5px; }
.dw-ai-loading {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 18px 4px;
  font-size: 12.5px;
  color: var(--dsw-alias-label-secondary, #8b919d);
}
.dw-ai-error { display: flex; flex-direction: column; gap: 4px; padding: 10px 2px; }
.dw-ai-done { display: flex; flex-direction: column; gap: 8px; padding: 6px 2px; }
.dw-ai-link {
  align-self: flex-start;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--dsw-alias-brand-primary, #4b8bf5);
  font: inherit;
  font-size: 11.5px;
  text-decoration: underline;
  cursor: pointer;
}
.dw-form { display: flex; flex-direction: column; gap: 10px; padding: 10px 0 6px; }
.dw-form-row { display: flex; flex-direction: column; gap: 4px; }
.dw-form-split { display: flex; gap: 10px; }
.dw-form-split .dw-form-row:first-child { flex: 1 1 auto; }
.dw-form-split .dw-form-row:last-child { width: 108px; flex: 0 0 auto; }
.dw-form-label { font-size: 11.5px; color: var(--dsw-alias-label-secondary, #8b919d); }
.dw-form-input {
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2, #262930);
  color: inherit;
  font: inherit;
  font-size: 12.5px;
  outline: none;
}
.dw-form-input:focus { border-color: var(--dsw-alias-brand-primary, #4b8bf5); }
.dw-form-hint { font-size: 11px; color: var(--dsw-alias-label-secondary, #8b919d); }
/*
 * The zebra and hover rules paint td backgrounds, so these selectors carry the
 * same tbody/tr weight plus the cell class: an edited cell keeps its blue on every
 * row parity, and while the pointer is over it.
 */
.dw-grid tbody tr td.dw-cell-edited,
.dw-grid tbody tr:nth-child(even) td.dw-cell-edited,
.dw-grid tbody tr:hover td.dw-cell-edited {
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4b8bf5) 22%, transparent);
}
.dw-cell-text {
  display: block;
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dw-grid tbody tr td.dw-cell-selected,
.dw-grid tbody tr:nth-child(even) td.dw-cell-selected {
  outline: 1px solid var(--dsw-alias-brand-primary, #4b8bf5);
  outline-offset: -1px;
}
.dw-grid tbody tr td[data-dw-edit='1'] {
  max-width: 460px;
  height: auto;
  white-space: pre-wrap;
  vertical-align: top;
}
.dw-cell-view {
  margin: 0;
  padding: 10px 12px;
  max-height: 52vh;
  overflow: auto;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, #262930);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-all;
}
.dw-cell-dialog { width: min(720px, 100%); }
.dw-optimize-dialog { width: min(1100px, 100%); }
.dw-ddl-dialog { width: min(900px, 100%); }
/*
 * The DDL is the only scroll container in this dialog: one scrollbar pair, at the
 * code box, instead of the modal body plus the pre each growing their own.
 */
.dw-ddl-dialog .dw-modal-body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}
.dw-ddl-result {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}
.dw-ddl-result .dw-log-warn { margin-bottom: 6px; }
.dw-ddl-code {
  flex: 1 1 auto;
  min-height: 0;
  max-height: none;
  overflow: auto;
  /* Keep the server's line breaks: long COMMENTs scroll sideways, never wrap. */
  white-space: pre;
  word-break: normal;
}
.dw-diff { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.dw-diff-col { display: flex; flex-direction: column; min-width: 0; }
.dw-diff-head {
  padding-bottom: 5px;
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-size: 11px;
}
.dw-diff-pane {
  margin: 0;
  padding: 10px 12px;
  max-height: 320px;
  overflow: auto;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, #262930);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}
.dw-diff-del {
  border-radius: 2px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #e5534b) 26%, transparent);
}
.dw-diff-add {
  border-radius: 2px;
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #3fb950) 26%, transparent);
}
@media (max-width: 720px) {
  .dw-diff { grid-template-columns: 1fr; }
}
.dw-optimize-model { padding-bottom: 8px; color: var(--dsw-alias-label-secondary, #8b919d); font-size: 11px; }
.dw-optimize-notes {
  max-height: 120px;
  overflow: auto;
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
}
.dw-grid tbody tr td[data-dw-edit='1'],
.dw-grid tbody tr:nth-child(even) td[data-dw-edit='1'] {
  outline: 2px solid var(--dsw-alias-state-business-primary, #4b8bf5);
  outline-offset: -2px;
  background: var(--dsw-alias-bg-layer-2, #262930);
}
.dw-edit-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 20px;
  padding: 0 7px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4b8bf5) 16%, transparent);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  font-size: 11px;
}
.dw-edit-clear {
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 11px;
  text-decoration: underline;
  cursor: pointer;
}
.dw-node-tag {
  margin-left: 6px;
  padding: 0 4px;
  border-radius: 4px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .12));
  color: var(--dsw-alias-label-secondary, #8b919d);
  font-size: 10px;
}
.dw-menu-danger { color: var(--dsw-alias-state-danger-primary, #e5534b); }
.dw-pager { display: inline-flex; align-items: center; gap: 6px; }
.dw-pager-btn {
  height: 20px;
  padding: 0 7px;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  border-radius: 5px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.dw-pager-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .12)); }
.dw-pager-btn:disabled { opacity: .4; cursor: default; }
.dw-pager-label { font-size: 11px; color: var(--dsw-alias-label-secondary, #8b919d); white-space: nowrap; }
.dw-schema-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 0 6px; }
.dw-schema-list { display: flex; flex-direction: column; gap: 1px; max-height: 340px; overflow: auto; padding: 2px 0; }
.dw-schema-row {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 8px;
  border-radius: 6px;
  font-size: 12.5px;
  cursor: pointer;
}
.dw-schema-row:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .12)); }
.dw-schema-row.locked { cursor: default; color: var(--dsw-alias-label-secondary, #8b919d); }
.dw-schema-box { accent-color: var(--dsw-alias-state-business-primary, #4b8bf5); }
.dw-schema-name { flex: 0 1 auto; }

/* An icon-only control says what it does on hover; a native title waits a second
   and cannot be styled, which is too late for a row of unlabelled buttons. */
.dw-hint { position: relative; }
.dw-hint::after {
  content: attr(data-tip);
  position: absolute;
  top: calc(100% + 7px);
  right: 0;
  z-index: 45;
  width: max-content;
  max-width: 240px;
  padding: 5px 8px;
  border: 1px solid var(--dsw-alias-border-l1, #31353d);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2, #262930);
  color: var(--dsw-alias-label-primary, #e6e8ec);
  box-shadow: 0 8px 24px rgba(0, 0, 0, .35);
  font-size: 11.5px;
  font-weight: 400;
  line-height: 1.45;
  letter-spacing: 0;
  text-transform: none;
  text-align: left;
  white-space: normal;
  opacity: 0;
  transform: translateY(-2px);
  pointer-events: none;
  transition: opacity 90ms ease 140ms, transform 90ms ease 140ms;
}
.dw-hint:hover::after, .dw-hint:focus-visible::after { opacity: 1; transform: none; }


`

function DwStyles() {
  return h('style', { key: 'dw-style' }, DW_CSS)
}
