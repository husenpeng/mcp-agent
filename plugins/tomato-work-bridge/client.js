/* tomato-work-bridge client half — two surfaces over one host plugin:
 * · main panel + sidebar entry "Work Autoswap": the local-work ticket board;
 * · Settings section "WeChat iLink": the WeChat quick-reply channel only.
 * Talks to the host over same-origin /api/workbridge/*. React via the module
 * loader's require. */
window.__ModuleLoader__.load({
  id: 'tomato-work-bridge',
  factory: (require) => {
    const module = { exports: {} }; const exports = module.exports;
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;

    /* ── CSS: Tomato light tokens + brand accents ── */
    const CSS = `
.wb-root{--wb-bg:#fff;--wb-layer2:#F9FAFB;--wb-layer3:#F3F4F6;--wb-overlay:#E1E3E5;
--wb-ink:#171717;--wb-ink2:#444749;--wb-ink3:#5C5F60;--wb-caption:#6C6F70;--wb-dimmed:#C5C7C9;
--wb-l1:rgba(25,27,28,.04);--wb-l2:rgba(25,27,28,.08);--wb-l3:rgba(25,27,28,.12);--wb-l4:rgba(25,27,28,.16);
--wb-hover:rgba(25,27,28,.05);--wb-active:rgba(25,27,28,.1);
--wb-brand:#FF2828;--wb-business:#B71616;--wb-hero:linear-gradient(135deg,#FF0000 14.64%,#FF9253 85.36%);
--wb-cta:linear-gradient(to right,#FF2828,#FD795C);
--wb-bubble:#FFE9E9;--wb-selector:#F0F2F4;--wb-sidebar:#ECEAE8;
--wb-ok:#177841;--wb-ok-soft:#CDF8D3;--wb-warn:#8F6700;--wb-warn-soft:#FCF4DD;--wb-err:#BA1A1A;--wb-err-soft:#FCE6E2;
--wb-info:#4176E6;--wb-info-soft:#E3EDFD;
--wb-r-sm:8px;--wb-r-md:14px;--wb-r-lg:16px;--wb-r-xl:24px;
--wb-shadow-card:0 1px 5px rgba(17,24,39,.1);--wb-shadow-panel:0 12px 32px rgba(17,24,39,.07);
--wb-mono:'SF Mono','JetBrains Mono',Menlo,Consolas,monospace;
--wb-sans:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;
display:flex;flex-direction:column;height:100%;min-height:0;background:var(--wb-bg);color:var(--wb-ink);font:14px/22px var(--wb-sans);overflow:hidden}
.wb-root *{box-sizing:border-box}
.wb-root button{font:inherit;cursor:pointer;border:none;background:none;color:inherit}
.wb-root button:disabled{opacity:.4;cursor:not-allowed}
.wb-root input,.wb-root textarea,.wb-root select{font:inherit;color:inherit;background:none;border:none;outline:none}
.wb-root ::-webkit-scrollbar{width:6px;height:6px}
.wb-root ::-webkit-scrollbar-thumb{background:var(--wb-overlay);border-radius:999px}
.wb-root ::-webkit-scrollbar-track{background:transparent}
/* live connection state lives in the conversation toolbar */
.wb-conn{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--wb-ink3);font-family:var(--wb-mono);flex:none}
.wb-conn i{width:7px;height:7px;border-radius:50%;background:var(--wb-ok)}
.wb-conn.off i{background:var(--wb-err);animation:wb-blink 1.2s infinite}
@keyframes wb-blink{50%{opacity:.35}}
/* body: roster + tickets + optional detail */
.wb-body{flex:1;display:grid;grid-template-columns:248px minmax(320px,1fr) 340px;min-height:0;transition:grid-template-columns .2s ease}
.wb-body.roster-collapsed{grid-template-columns:76px minmax(320px,1fr) 340px}
.wb-body.install-mode{grid-template-columns:248px minmax(0,1fr)}
.wb-body.install-mode.roster-collapsed{grid-template-columns:76px minmax(0,1fr)}
.install-mode .wb-detail{display:none}
@media(max-width:1100px){.wb-body:not(.roster-collapsed):not(.install-mode){grid-template-columns:216px minmax(280px,1fr) 300px}.wb-body.install-mode:not(.roster-collapsed){grid-template-columns:216px minmax(0,1fr)}}
.wb-mobile-work{display:none}
@media(max-width:860px){.wb-body,.wb-body.roster-collapsed,.wb-body.install-mode,.wb-body.install-mode.roster-collapsed,.wb-body:not(.roster-collapsed):not(.install-mode),.wb-body.install-mode:not(.roster-collapsed){grid-template-columns:minmax(0,1fr)}.wb-body>.wb-roster,.wb-body>.wb-detail{display:none}.wb-tickets-head{gap:6px;padding:10px}.wb-tickets-title{display:none}.wb-ws{max-width:36px;padding:0 8px}.wb-ws .pth,.wb-ws .cv,.wb-conn{display:none}.wb-mobile-work{display:block;flex:1 1 160px;min-width:120px;max-width:220px;height:30px;padding:0 8px;border:1px solid var(--wb-l3);border-radius:8px;background:var(--wb-bg);font-size:12px}}
/* roster: quiet navigation, with a compact icon-only mode */
.wb-roster{border-right:.5px solid var(--wb-l2);background:var(--wb-layer2);display:flex;flex-direction:column;min-height:0;padding:10px 10px 12px;overflow:hidden}
.wb-roster-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:42px;padding:0 2px 8px 8px}
.wb-roster-heading{display:flex;align-items:baseline;gap:8px;min-width:0}
.wb-roster-title{font-size:12px;font-weight:600;color:var(--wb-ink2);white-space:nowrap}
.wb-roster-head .n{font-size:10px;color:var(--wb-caption);font-family:var(--wb-mono);font-weight:400;white-space:nowrap}
.wb-collapse-btn{width:30px;height:30px;border-radius:var(--wb-r-sm);display:grid;place-items:center;color:var(--wb-ink3);flex:none}
.wb-collapse-btn:hover{background:var(--wb-hover);color:var(--wb-ink)}
.wb-collapse-btn svg{transition:transform .2s ease}
.wb-work-list{flex:1;overflow-y:auto;overflow-x:hidden;display:flex;flex-direction:column;gap:3px;padding:2px 0 10px}
.wb-work{position:relative;display:flex;align-items:center;gap:10px;min-height:54px;padding:7px 9px;border:1px solid transparent;border-radius:12px;background:transparent;cursor:pointer;text-align:left;transition:background .15s,border-color .15s;color:var(--wb-ink2);flex:none}
.wb-work::before{content:'';position:absolute;left:-1px;top:16px;bottom:16px;width:3px;border-radius:999px;background:transparent}
.wb-work:hover{background:var(--wb-hover);border-color:var(--wb-l1)}
.wb-work.on{border-color:color-mix(in srgb,var(--wb-work-color,var(--wb-brand)) 14%,transparent);background:color-mix(in srgb,var(--wb-work-color,var(--wb-brand)) 9%,var(--wb-bg));color:var(--wb-ink)}
.wb-work.on::before{background:var(--wb-work-color,var(--wb-brand))}
.wb-work-glyph{width:32px;height:32px;border-radius:9px;display:grid;place-items:center;flex:none;background:color-mix(in srgb,var(--wb-work-color,var(--wb-brand)) 10%,var(--wb-bg));box-shadow:inset 0 0 0 .5px color-mix(in srgb,var(--wb-work-color,var(--wb-brand)) 18%,transparent)}
.wb-work-icon{display:block;width:24px;height:24px;object-fit:contain;flex:none}
.wb-work-info{flex:1;min-width:0}
.wb-work-name{font-size:12.5px;font-weight:500;line-height:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-work-meta{display:flex;align-items:center;gap:5px;font-size:10.5px;line-height:16px;color:var(--wb-ink3);margin-top:2px}
.wb-transport{font-size:9px;font-weight:500;padding:0 4px;border-radius:4px;text-transform:uppercase;letter-spacing:.3px}
.wb-transport.cli{background:var(--wb-info-soft);color:var(--wb-info)}
.wb-transport.http{background:var(--wb-ok-soft);color:var(--wb-ok)}
.wb-transport.gui{background:var(--wb-bubble);color:var(--wb-business)}
.wb-dot{width:6px;height:6px;border-radius:50%;flex:none}
.wb-dot.ready{background:var(--wb-ok)}.wb-dot.not-logged-in{background:var(--wb-warn)}.wb-dot.gui-only,.wb-dot.gui-confirmed{background:var(--wb-business)}.wb-dot.absent{background:var(--wb-dimmed)}
.roster-collapsed .wb-roster{padding:10px 9px 12px}
.roster-collapsed .wb-roster-head{justify-content:center;padding:0 0 10px}
.roster-collapsed .wb-roster-heading{display:none}
.roster-collapsed .wb-collapse-btn svg{transform:rotate(180deg)}
.roster-collapsed .wb-work-list{align-items:center;gap:6px}
.roster-collapsed .wb-work{width:48px;min-height:48px;padding:7px;justify-content:center;border-radius:14px}
.roster-collapsed .wb-work::before{left:-5px;top:14px;bottom:14px}
.roster-collapsed .wb-work-info{display:none}
.roster-collapsed .wb-work::after{content:'';position:absolute;right:5px;bottom:5px;width:7px;height:7px;border-radius:50%;background:var(--wb-dimmed);border:2px solid var(--wb-layer2)}
.roster-collapsed .wb-work.status-ready::after{background:var(--wb-ok)}
.roster-collapsed .wb-work.status-not-logged-in::after{background:var(--wb-warn)}
.roster-collapsed .wb-work.status-gui-only::after,.roster-collapsed .wb-work.status-gui-confirmed::after{background:var(--wb-business)}
/* tickets (center) */
.wb-tickets{display:flex;flex-direction:column;min-height:0;min-width:0;background:var(--wb-bg)}
.wb-tickets-head{flex:none;display:flex;align-items:center;gap:10px;padding:10px 18px;border-bottom:.5px solid var(--wb-l3)}
.wb-ws{display:inline-flex;align-items:center;gap:5px;min-height:26px;padding:0 8px;border-radius:var(--wb-r-sm);cursor:pointer;font-size:12.5px;font-weight:500;color:var(--wb-ink);max-width:300px}
.wb-ws:hover{background:var(--wb-hover)}
.wb-ws .pth{font-family:var(--wb-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-ws .cv{color:var(--wb-ink3);font-size:10px}
.wb-tickets-title{flex:1;min-width:0;font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-tickets-title .mt{font-weight:400;font-size:11px;color:var(--wb-ink3);font-family:var(--wb-mono);margin-left:6px}
.wb-back{padding:3px 9px;border-radius:var(--wb-r-sm);font-size:11.5px;color:var(--wb-ink2)}
.wb-back:hover{background:var(--wb-hover)}
.wb-ticket-scroll{flex:1;overflow-y:auto;padding:14px 18px;display:flex;flex-direction:column;gap:10px}
.wb-empty{display:flex;flex-direction:column;align-items:center;gap:12px;color:var(--wb-ink3);text-align:center;margin-top:48px;font-size:13px;line-height:20px}
.wb-empty .eg{width:46px;height:46px;border-radius:var(--wb-r-md);background:#fff;display:grid;place-items:center;color:var(--wb-ink);box-shadow:inset 0 0 0 .5px var(--wb-l1)}
.wb-empty .eg .wb-work-icon{width:28px;height:28px}
.wb-empty b{color:var(--wb-ink2);font-weight:500}
/* ticket card */
.wb-ticket{border:.5px solid var(--wb-l2);border-radius:var(--wb-r-lg);background:var(--wb-bg);box-shadow:var(--wb-shadow-card);overflow:hidden;border-left:3px solid var(--wb-work-color,var(--wb-brand))}
.wb-ticket-head{display:flex;align-items:center;gap:9px;padding:10px 14px;cursor:pointer;user-select:none}
.wb-ticket-head:hover{background:var(--wb-layer2)}
.wb-ticket-seq{font-size:11px;color:var(--wb-ink3);font-family:var(--wb-mono);flex:none}
.wb-ticket-subj{flex:1;min-width:0;font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-ticket-time{font-size:10.5px;color:var(--wb-ink3);font-family:var(--wb-mono);flex:none}
.wb-chev{color:var(--wb-ink3);transition:transform .15s;flex:none;font-size:11px}
.wb-ticket.open .wb-chev{transform:rotate(180deg)}
.wb-ticket-body{display:none;padding:0 14px 12px}
.wb-ticket.open .wb-ticket-body{display:block}
.wb-tags{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;align-items:center}
.wb-tag{font-size:10.5px;font-weight:500;padding:1px 7px;border-radius:6px;white-space:nowrap}
.wb-tag.transport{background:var(--wb-layer3);color:var(--wb-ink3);font-family:var(--wb-mono);text-transform:uppercase;font-size:9.5px}
.wb-tag.model{background:var(--wb-info-soft);color:var(--wb-info)}
.wb-tag.perm{background:var(--wb-layer3);color:var(--wb-ink2)}
.wb-tag.direct{background:var(--wb-ok-soft);color:var(--wb-ok)}
.wb-tag.fallback{background:var(--wb-warn-soft);color:var(--wb-warn);cursor:help}
.wb-tag.run{background:var(--wb-info-soft);color:var(--wb-info)}
.wb-tag.ok{background:var(--wb-ok-soft);color:var(--wb-ok)}
.wb-tag.err{background:var(--wb-err-soft);color:var(--wb-err)}
.wb-tag.abort{background:var(--wb-layer3);color:var(--wb-ink3)}
.wb-cancel{padding:2px 9px;border-radius:6px;font-size:11px;color:var(--wb-err);border:.5px solid var(--wb-err)}
.wb-cancel:hover{background:var(--wb-err-soft)}
.wb-files{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px}
.wb-file-chip{font-size:10.5px;font-family:var(--wb-mono);padding:2px 7px;border-radius:6px;background:var(--wb-layer2);color:var(--wb-ink2);border:.5px solid var(--wb-l2)}
.wb-log{display:flex;flex-direction:column;gap:3px;font-family:var(--wb-mono);font-size:11px;line-height:1.6;max-height:190px;overflow-y:auto;margin-bottom:8px;color:var(--wb-ink3)}
.wb-log-ln{display:flex;gap:7px}
.wb-log-ln .g{flex:none;width:13px;text-align:center}
.wb-log-ln.err{color:var(--wb-err)}.wb-log-ln.warn{color:var(--wb-warn)}.wb-log-ln.fb{color:var(--wb-warn)}.wb-log-ln.ok{color:var(--wb-ok)}
.wb-out{border:.5px solid var(--wb-l2);border-radius:var(--wb-r-md);background:var(--wb-layer2);padding:9px 12px;font-size:12px;line-height:1.6;white-space:pre-wrap;max-height:170px;overflow-y:auto;margin-bottom:8px}
.wb-out.err{border-color:var(--wb-err)}
.wb-out .oh{font-weight:500;margin-bottom:3px}
.wb-tele{display:flex;gap:12px;flex-wrap:wrap;font-size:10.5px;color:var(--wb-ink3);font-family:var(--wb-mono);padding:6px 0;border-top:.5px solid var(--wb-l1);font-variant-numeric:tabular-nums}
.wb-tele b{color:var(--wb-ink);font-weight:500}
.wb-route{font-size:10.5px;color:var(--wb-caption)}
.wb-route summary{cursor:pointer;color:var(--wb-ink3)}
.wb-route pre{margin-top:5px;background:var(--wb-layer2);border-radius:var(--wb-r-sm);padding:7px;overflow-x:auto;font-size:10px;line-height:1.5;color:var(--wb-ink3)}
/* composer (bottom of center) */
.wb-composer{flex:none;padding:10px 18px 14px;border-top:.5px solid var(--wb-l3)}
.wb-composer-card{background:var(--wb-bg);border:.5px solid var(--wb-l2);border-radius:var(--wb-r-xl);box-shadow:var(--wb-shadow-card);padding:10px 12px;display:flex;flex-direction:column;gap:9px}
.wb-composer-card.dragover{border-color:var(--wb-brand);box-shadow:0 0 0 3px rgba(255,40,40,.1)}
.wb-attach-rail{display:flex;flex-wrap:wrap;gap:7px}
.wb-attach{display:flex;align-items:center;gap:7px;padding:5px 9px;border-radius:var(--wb-r-md);background:var(--wb-layer2);border:.5px solid var(--wb-l2);max-width:220px}
.wb-attach .an{flex:1;min-width:0;font-size:12px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-attach .ab{font-size:10px;color:var(--wb-ink3);font-family:var(--wb-mono)}
.wb-attach .ax{width:16px;height:16px;border-radius:50%;background:var(--wb-ink2);color:#fff;display:grid;place-items:center;font-size:10px;cursor:pointer;flex:none}
.wb-attach.uploading{opacity:.55}
.wb-drop-hint{font-size:11px;color:var(--wb-caption);padding:0 2px}
.wb-draft{width:100%;min-height:38px;max-height:180px;resize:none;font-size:13.5px;line-height:1.55;color:var(--wb-ink);padding:2px 4px;caret-color:var(--wb-business)}
.wb-draft::placeholder{color:var(--wb-caption)}
.wb-tool-row{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.wb-tool-row .grow{flex:1}
.wb-icon-btn{width:28px;height:28px;border-radius:50%;background:var(--wb-selector);color:var(--wb-ink);display:grid;place-items:center;flex:none}
.wb-icon-btn:hover{background:var(--wb-layer3)}
.wb-chip-select{height:28px;padding:0 22px 0 9px;border-radius:var(--wb-r-sm);background:var(--wb-layer2);border:.5px solid var(--wb-l2);color:var(--wb-ink2);font-size:12px;font-weight:500;cursor:pointer;appearance:none;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' stroke='%236C6F70' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 6px center;max-width:220px}
.wb-chip-select:hover{border-color:var(--wb-l4)}
.wb-chip-select:disabled{opacity:.45;cursor:default}
.wb-send{width:34px;height:34px;border-radius:50%;background:var(--wb-cta);color:#fff;display:grid;place-items:center;flex:none;box-shadow:0 3px 10px rgba(255,40,40,.3);transition:transform .1s,filter .15s}
.wb-send:hover:not(:disabled){filter:brightness(1.06)}
.wb-send:active:not(:disabled){transform:scale(.94)}
.wb-adv{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;border-radius:6px;font-size:11px;color:var(--wb-caption);cursor:pointer}
.wb-adv:hover{background:var(--wb-hover);color:var(--wb-ink3)}
.wb-fault-row{display:none;gap:6px;align-items:center;flex-wrap:wrap}
.wb-fault-row.show{display:flex}
.wb-fault-row .lbl{font-size:10.5px;color:var(--wb-caption)}
.wb-fault{height:22px;padding:0 8px;border-radius:6px;font-size:10.5px;color:var(--wb-ink3);border:.5px solid var(--wb-l2);cursor:pointer}
.wb-fault:hover{background:var(--wb-hover)}
.wb-fault.on{border-color:var(--wb-err);color:var(--wb-err)}
/* installation view replaces conversation and composer for an absent CLI */
.wb-install-view{flex:1;min-height:0;overflow-y:auto;background:var(--wb-layer2);padding:40px 32px 48px}
.wb-loading-page{display:grid;place-items:center;background:#fff}
.wb-loading-card{width:min(400px,100%);padding:36px 32px 32px;border:1px solid var(--wb-l2);border-radius:20px;background:#fff;box-shadow:0 16px 42px rgba(31,35,48,.06);text-align:center}
.wb-loading-card>.wb-work-icon{width:56px;height:56px;padding:14px;border-radius:16px;margin-bottom:20px}
.wb-loading-eyebrow{font-size:10px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--wb-caption);margin-bottom:8px}
.wb-loading-title{margin:0;color:var(--wb-ink);font-size:21px;line-height:30px;font-weight:650}
.wb-loading-subtitle{margin:10px 0 0;color:var(--wb-ink3);font-size:12px;line-height:20px}
.wb-loading-line{width:144px;height:3px;margin:24px auto 0;border-radius:99px;background:var(--wb-l2);overflow:hidden}
.wb-loading-line:after{content:'';display:block;width:48px;height:100%;border-radius:inherit;background:var(--wb-work-color,var(--wb-brand));animation:wb-loading-line 1.2s ease-in-out infinite}
.wb-loading-action{margin:22px auto 0}
@keyframes wb-loading-line{0%{transform:translateX(-52px)}50%{transform:translateX(72px)}100%{transform:translateX(148px)}}
@media (prefers-reduced-motion:reduce){.wb-loading-line:after{animation:none;transform:translateX(48px)}}
.wb-install-inner{width:min(680px,100%);margin:0 auto;display:flex;flex-direction:column;gap:24px}
.wb-install-heading{display:flex;align-items:flex-start;gap:14px}
.wb-install-glyph{width:48px;height:48px;border-radius:14px;display:grid;place-items:center;background:color-mix(in srgb,var(--wb-work-color,var(--wb-brand)) 10%,var(--wb-bg));color:var(--wb-ink);flex:none;box-shadow:inset 0 0 0 .5px color-mix(in srgb,var(--wb-work-color,var(--wb-brand)) 18%,transparent)}
.wb-install-glyph .wb-work-icon{width:32px;height:32px}
.wb-install-heading-text{flex:1;min-width:0}
.wb-install-eyebrow{font-size:10px;line-height:16px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--wb-caption)}
.wb-install-title{font-size:24px;line-height:32px;font-weight:600;letter-spacing:-.02em;margin:2px 0 4px;color:var(--wb-ink)}
.wb-install-subtitle{font-size:13px;line-height:20px;color:var(--wb-ink3);margin:0}
.wb-install-pill{font-size:10px;line-height:18px;padding:1px 8px;border:1px solid var(--wb-l2);border-radius:999px;background:var(--wb-bg);color:var(--wb-caption);white-space:nowrap}
.wb-agent-card{border:1px solid color-mix(in srgb,var(--wb-brand) 16%,var(--wb-l2));border-radius:20px;background:var(--wb-bg);padding:22px;box-shadow:0 8px 28px rgba(17,24,39,.05)}
.wb-agent-card.has-error{border-color:color-mix(in srgb,var(--wb-err) 28%,var(--wb-l2))}
.wb-agent-card.has-error .wb-agent-icon{background:var(--wb-err-soft);color:var(--wb-err)}
.wb-agent-card.has-error .wb-agent-desc{color:var(--wb-err);white-space:pre-wrap;overflow-wrap:anywhere}
.wb-agent-intro{display:flex;align-items:flex-start;gap:14px}
.wb-agent-icon{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;background:var(--wb-layer3);color:var(--wb-business);flex:none}
.wb-agent-icon .wb-work-icon{width:26px;height:26px}
.wb-agent-copy{flex:1;min-width:0}
.wb-agent-title{font-size:15px;line-height:22px;font-weight:600;color:var(--wb-ink)}
.wb-agent-desc{font-size:12px;line-height:19px;color:var(--wb-ink3);margin-top:4px;max-width:440px}
.wb-install-actions{display:flex;align-items:center;gap:8px;flex:none}
.wb-install-action{height:38px;padding:0 16px;border-radius:12px;white-space:nowrap}
.wb-install-cancel{height:38px;padding:0 12px;border-radius:12px;white-space:nowrap;color:var(--wb-err)}
.wb-agent-note{font-size:10.5px;line-height:17px;color:var(--wb-caption);margin-top:14px;padding-top:12px;border-top:.5px solid var(--wb-l1)}
.wb-install-progress{list-style:none;display:flex;flex-direction:column;gap:10px;margin:18px 0 0;padding:16px 0 0;border-top:.5px solid var(--wb-l1)}
.wb-install-step{display:flex;align-items:center;gap:10px;font-size:12px;line-height:18px;color:var(--wb-caption)}
.wb-install-step-mark{width:20px;height:20px;border-radius:50%;display:grid;place-items:center;border:1px solid var(--wb-l2);background:var(--wb-layer2);color:var(--wb-caption);flex:none}
.wb-install-step.active{color:var(--wb-ink)}
.wb-install-step.active .wb-install-step-mark{border-color:var(--wb-info);color:var(--wb-info);background:var(--wb-info-soft)}
.wb-install-step.done{color:var(--wb-ok)}
.wb-install-step.done .wb-install-step-mark{border-color:var(--wb-ok);color:var(--wb-ok);background:var(--wb-ok-soft)}
.wb-install-step.stopped{color:var(--wb-err)}
.wb-install-step.stopped .wb-install-step-mark{border-color:var(--wb-err);color:var(--wb-err);background:var(--wb-err-soft)}
.wb-install-spinner{width:10px;height:10px;border:1.5px solid currentColor;border-right-color:transparent;border-radius:50%;animation:wb-install-spin .8s linear infinite}
@keyframes wb-install-spin{to{transform:rotate(360deg)}}
.wb-manual{display:flex;flex-direction:column;gap:12px}
.wb-manual-title{font-size:13px;line-height:20px;font-weight:600;color:var(--wb-ink2)}
.wb-manual-desc{font-size:12px;line-height:19px;color:var(--wb-ink3);margin-top:2px}
.wb-manual-steps{display:flex;flex-direction:column;border:1px solid var(--wb-l2);border-radius:16px;background:var(--wb-bg);overflow:hidden}
.wb-manual-step{display:grid;grid-template-columns:26px minmax(0,1fr);gap:10px;padding:16px 18px;border-bottom:.5px solid var(--wb-l1)}
.wb-manual-step:last-child{border-bottom:none}
.wb-manual-index{width:24px;height:24px;border-radius:8px;display:grid;place-items:center;background:var(--wb-layer3);color:var(--wb-ink3);font:10px/16px var(--wb-mono)}
.wb-manual-label{font-size:12px;line-height:20px;font-weight:500;color:var(--wb-ink2)}
.wb-manual-hint{font-size:11px;line-height:17px;color:var(--wb-caption);margin-top:2px}
.wb-command{display:flex;align-items:center;gap:8px;margin-top:9px;padding:8px 8px 8px 12px;border-radius:10px;background:var(--wb-layer3);border:.5px solid var(--wb-l1)}
.wb-command code{flex:1;min-width:0;overflow-x:auto;font:11px/18px var(--wb-mono);color:var(--wb-ink2);white-space:nowrap}
.wb-copy-btn{width:28px;height:28px;border-radius:8px;display:grid;place-items:center;color:var(--wb-ink3);flex:none}
.wb-copy-btn:hover{background:var(--wb-bg);color:var(--wb-ink)}
.wb-install-doc{align-self:flex-start;font-size:11.5px;color:var(--wb-info);text-decoration:none}
.wb-install-doc:hover{text-decoration:underline}
.wb-auth-card{border:1px solid var(--wb-l2);border-radius:16px;background:var(--wb-bg);padding:18px;display:flex;flex-direction:column;gap:12px}
.wb-auth-endpoint{display:flex;flex-direction:column;gap:8px}
.wb-auth-endpoint .wb-auth-input{width:100%;flex:none}
.wb-auth-key-row{display:flex;gap:10px}
.wb-auth-input{flex:1;min-width:0;height:38px;padding:0 12px;border:1px solid var(--wb-l3);border-radius:11px;background:var(--wb-layer2);color:var(--wb-ink);font:12px/18px var(--wb-mono);outline:none}
.wb-auth-input:focus{border-color:var(--wb-info);background:var(--wb-bg)}
.wb-auth-input::placeholder{color:var(--wb-dimmed)}
.wb-auth-key-row .wb-btn{height:38px;padding:0 16px;border-radius:11px;white-space:nowrap}
.wb-auth-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:10.5px;line-height:17px;color:var(--wb-caption)}
.wb-auth-foot a{color:var(--wb-info);text-decoration:none;white-space:nowrap}
.wb-auth-foot a:hover{text-decoration:underline}
.wb-auth-refresh{display:flex;align-items:center;gap:7px;color:var(--wb-info);font-size:11px}
.wb-auth-command-row{padding:14px 0 0;border:none}
/* detail (right) */
.wb-detail{border-left:.5px solid var(--wb-l3);background:var(--wb-layer2);overflow-y:auto;padding:0}
.wb-detail section{border-bottom:.5px solid var(--wb-l1)}
.wb-detail summary{display:flex;align-items:center;gap:6px;height:38px;padding:0 16px;cursor:pointer;font-size:12px;font-weight:500;color:var(--wb-ink2);list-style:none;user-select:none}
.wb-detail summary::-webkit-details-marker{display:none}
.wb-detail summary:hover{background:var(--wb-hover)}
.wb-detail summary .sc{font-size:9px;color:var(--wb-ink3);transition:transform .15s}
.wb-detail details[open] summary .sc{transform:rotate(90deg)}
.wb-detail summary .hint{margin-left:auto;font-weight:400;font-size:10.5px;color:var(--wb-caption)}
.wb-sec-body{padding:4px 16px 14px}
.wb-facts{display:flex;flex-direction:column;gap:5px;font-size:11.5px;line-height:17px;color:var(--wb-ink3)}
.wb-facts b{color:var(--wb-ink);font-weight:500}
.wb-facts .warn{color:var(--wb-warn)}
.wb-changed{display:flex;flex-direction:column;gap:7px}
.wb-changed-card{display:flex;align-items:center;gap:9px;padding:8px 11px;border-radius:var(--wb-r-md);background:var(--wb-bg);border:.5px solid var(--wb-l2);cursor:pointer;text-align:left;box-shadow:var(--wb-shadow-card)}
.wb-changed-card:hover{border-color:var(--wb-l4)}
.wb-changed-card .ci{width:26px;height:26px;border-radius:7px;background:var(--wb-layer3);display:grid;place-items:center;color:var(--wb-ink2);flex:none}
.wb-changed-card .cb{flex:1;min-width:0}
.wb-changed-card .cn{font-size:12px;font-weight:500;font-family:var(--wb-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-changed-card .cm{display:flex;gap:6px;align-items:center;font-size:10.5px;color:var(--wb-ink3);margin-top:1px}
.wb-ctag{font-size:9.5px;font-weight:500;padding:0 5px;border-radius:4px}
.wb-ctag.add{background:var(--wb-ok-soft);color:var(--wb-ok)}
.wb-ctag.mod{background:var(--wb-warn-soft);color:var(--wb-warn)}
.wb-changed-empty{padding:12px;color:var(--wb-ink3);font-size:11.5px;text-align:center;border:.5px dashed var(--wb-l2);border-radius:var(--wb-r-md);line-height:1.6}
.wb-field{margin-bottom:9px}
.wb-field label{display:block;font-size:10.5px;color:var(--wb-ink3);margin-bottom:3px}
.wb-field-input{display:flex;align-items:center;height:32px;padding:0 9px;border-radius:var(--wb-r-md);background:var(--wb-bg);border:.5px solid var(--wb-l4)}
.wb-field-input:focus-within{border-color:var(--wb-business)}
.wb-field-input input{flex:1;min-width:0;font-size:13px;color:var(--wb-ink)}
.wb-field-input input::placeholder{color:var(--wb-dimmed)}
.wb-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:30px;padding:0 13px;border-radius:var(--wb-r-md);font-size:12.5px;font-weight:500;cursor:pointer}
.wb-btn-primary{background:var(--wb-cta);color:#fff}
.wb-btn-primary:hover:not(:disabled){filter:brightness(1.06)}
.wb-btn-outline{background:var(--wb-bg);border:.5px solid var(--wb-l3);color:var(--wb-ink)}
.wb-btn-outline:hover:not(:disabled){background:var(--wb-hover)}
.wb-btn-block{width:100%}
.wb-sync-note{font-size:10.5px;color:var(--wb-caption);margin-top:6px;font-family:var(--wb-mono)}
.wb-usage{border:.5px solid var(--wb-l2);border-radius:var(--wb-r-md);padding:10px 12px;background:var(--wb-bg)}
.wb-u-row{display:flex;justify-content:space-between;font-size:11.5px;color:var(--wb-ink3);padding:1px 0;font-family:var(--wb-mono);font-variant-numeric:tabular-nums}
.wb-u-row b{color:var(--wb-ink);font-weight:500}
.wb-u-models{margin-top:6px;font-size:10px;color:var(--wb-info);font-family:var(--wb-mono);line-height:1.5}
/* modals */
.wb-mask{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.24)}
.wb-dialog{position:relative;display:flex;flex-direction:column;width:min(640px,100%);max-height:calc(100dvh - 48px);border-radius:var(--wb-r-xl);background:var(--wb-bg);box-shadow:var(--wb-shadow-panel);overflow:hidden;animation:wb-pop .18s}
@keyframes wb-pop{from{opacity:0;transform:scale(.97)}to{opacity:1;transform:scale(1)}}
.wb-dialog-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:18px 20px 12px;border-bottom:.5px solid var(--wb-l3);flex:none}
.wb-dialog-title{font-size:15px;font-weight:500}
.wb-dialog-close{width:28px;height:28px;border-radius:var(--wb-r-sm);display:grid;place-items:center;color:var(--wb-ink3)}
.wb-dialog-close:hover{background:var(--wb-hover)}
.wb-dir-crumb{display:flex;align-items:center;gap:4px;padding:10px 20px;flex-wrap:wrap;flex:none}
.wb-dir-crumb .crumb{font-size:12px;color:var(--wb-ink2);cursor:pointer;padding:2px 5px;border-radius:4px;font-family:var(--wb-mono)}
.wb-dir-crumb .crumb:hover{background:var(--wb-hover);color:var(--wb-ink)}
.wb-dir-crumb .sep{color:var(--wb-ink3);font-size:11px}
.wb-dir-cols{flex:1;display:flex;gap:12px;padding:0 20px;overflow-x:auto;min-height:200px}
.wb-dir-col{flex:1;min-width:220px;overflow-y:auto;display:flex;flex-direction:column;gap:2px}
.wb-dir-row{display:flex;align-items:center;gap:6px;height:30px;padding:0 8px;border-radius:var(--wb-r-sm);cursor:pointer;font-size:12.5px}
.wb-dir-row:hover{background:var(--wb-hover)}
.wb-dir-row.sel{background:var(--wb-active)}
.wb-dir-row .di{color:var(--wb-warn);flex:none}
.wb-dir-row .dn{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.wb-dir-row .dc{color:var(--wb-ink3)}
.wb-dir-status{padding:6px 20px;font-size:11.5px;color:var(--wb-ink3);flex:none}
.wb-dialog-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:14px 20px;border-top:.5px solid var(--wb-l3);flex:none}
.wb-dialog-foot .gap{flex:1}
.wb-edit-dialog{width:min(680px,100%);height:min(540px,calc(100dvh - 48px))}
.wb-edit-name{font-family:var(--wb-mono);font-size:12.5px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-edit-size{font-size:10.5px;color:var(--wb-ink3);font-family:var(--wb-mono)}
.wb-edit-body{flex:1;padding:12px 20px;display:flex;min-height:0}
.wb-edit-area{flex:1;resize:none;border:.5px solid var(--wb-l2);border-radius:var(--wb-r-md);background:var(--wb-layer2);padding:10px 12px;font-family:var(--wb-mono);font-size:12px;line-height:1.6;color:var(--wb-ink)}
.wb-edit-area:focus{border-color:var(--wb-business)}
.wb-toast{position:fixed;top:20px;left:50%;transform:translateX(-50%);z-index:1100;background:var(--wb-ink);color:#fff;padding:9px 16px;border-radius:var(--wb-r-md);font-size:12.5px;box-shadow:var(--wb-shadow-panel);opacity:0;pointer-events:none;transition:opacity .2s}
.wb-toast.show{opacity:1}
@media(prefers-reduced-motion:reduce){.wb-root *{animation:none!important;transition:none!important}}

/* settings section mode: transparent surface riding the settings panel fill,
   semantic dsw tokens so light and dark themes both read; header + 20px rhythm
   matches the stock settings sections */
.wb-root.wb-settings{height:auto;min-height:0;overflow:visible;font-size:13px;background:transparent;color:var(--dsw-alias-label-primary)}
.wb-settings .wb-channel{flex:none;overflow:visible;padding:0;display:flex;flex-direction:column;gap:20px}
.wb-settings .wb-channel .wb-ilink{max-width:none}
.wb-sec-head{display:flex;flex-direction:column}
.wb-sec-title{margin:0;font-size:15px;line-height:22px;font-weight:500;color:var(--dsw-alias-label-primary)}
.wb-sec-desc{margin:4px 0 0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary)}
/* connection card: one settings-card row with status, identity, and actions */
.wb-conn-card{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-settings-card-fill)}
.wb-conn-row{display:flex;align-items:center;gap:10px}
.wb-conn-row .grow{flex:1}
.wb-conn-state{display:inline-flex;align-items:center;gap:8px;font-size:13px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary)}
.wb-conn-state i{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-idle-primary);flex:none}
.wb-conn-state.on i{background:var(--dsw-alias-state-success-primary)}
.wb-conn-count{font-size:12px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.wb-conn-meta{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);font-family:var(--wb-mono);overflow-wrap:anywhere}
.wb-conn-hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.wb-conn-err{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary)}
/* settings-mode buttons follow the shell's control geometry */
.wb-settings .wb-btn{height:30px;border-radius:var(--dsw-radius-sm);font-size:13px}
.wb-settings .wb-btn-primary{background:var(--dsw-brand-gradient-cta);color:#fff}
.wb-settings .wb-btn-outline{background:transparent;border:.5px solid var(--dsw-alias-border-l4);color:var(--dsw-alias-label-primary)}
.wb-settings .wb-btn-outline:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
/* answer-model fields: label above a layer-1 input, like the models section;
   declared before the area overrides so equal-specificity rules keep source order */
.wb-settings .wb-field{margin-bottom:0;display:flex;flex-direction:column;gap:6px}
.wb-settings .wb-field label{font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary);margin-bottom:0}
.wb-settings .wb-field-input{height:32px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.wb-settings .wb-field-input:focus-within{border-color:var(--dsw-alias-state-business-primary)}
.wb-settings .wb-field-input input{font-size:13px;color:var(--dsw-alias-label-primary)}
.wb-settings .wb-field-input input::placeholder{color:var(--dsw-alias-label-dimmed)}
.wb-settings .wb-ilink-cfg{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
.wb-settings .wb-field-wide{grid-column:1/-1}
.wb-settings .wb-field-area{height:auto;padding:8px 10px}
.wb-settings .wb-field-area textarea{flex:1;min-width:0;resize:vertical;font:inherit;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);background:none;border:none;outline:none}
.wb-settings .wb-field-area textarea::placeholder{color:var(--dsw-alias-label-dimmed)}
/* conversation history: expandable exchange rows inside one card */
.wb-hist{display:flex;flex-direction:column;border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-settings-card-fill);overflow:hidden}
.wb-hist-head{display:flex;align-items:center;gap:8px;padding:12px 16px;cursor:pointer;user-select:none}
.wb-hist-head:hover{background:var(--dsw-alias-interactive-bg-hover)}
.wb-hist-title{flex:1;font-size:13px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary)}
.wb-hist-n{font-size:12px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.wb-hist-chev{color:var(--dsw-alias-label-tertiary);transition:transform .15s;flex:none;display:flex}
.wb-hist.open .wb-hist-chev{transform:rotate(180deg)}
.wb-hist-body{display:none;border-top:.5px solid var(--dsw-alias-settings-card-stroke);max-height:360px;overflow-y:auto}
.wb-hist.open .wb-hist-body{display:block}
.wb-hist-empty{padding:16px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);text-align:center}
.wb-ex{padding:10px 16px;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.wb-ex:last-child{border-bottom:none}
.wb-ex-head{display:flex;align-items:center;gap:8px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);font-family:var(--wb-mono);margin-bottom:6px}
.wb-ex-head .who{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-ex-tag{font-size:10px;font-weight:500;padding:0 6px;border-radius:5px;flex:none}
.wb-ex-tag.ok{background:var(--dsw-alias-state-success-tertiary);color:var(--dsw-alias-state-success-primary)}
.wb-ex-tag.err{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary)}
.wb-ex-tag.mute{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-tertiary)}
.wb-bubble{max-width:92%;padding:7px 11px;border-radius:12px;font-size:13px;line-height:20px;white-space:pre-wrap;overflow-wrap:anywhere}
.wb-bubble.in{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);border-top-left-radius:4px;margin-bottom:6px}
.wb-bubble.out{background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-settings-card-stroke);color:var(--dsw-alias-label-primary);border-top-right-radius:4px;margin-left:auto}
.wb-ex-err{margin-top:6px;font-size:11px;line-height:16px;color:var(--dsw-alias-state-error-primary)}
/* QR bind panel keeps its dashed frame but rides theme tokens */
.wb-settings .wb-ilink-qr{border-color:var(--dsw-alias-border-l4);background:var(--dsw-alias-settings-card-fill)}
.wb-settings .wb-ilink-qr .t{color:var(--dsw-alias-label-secondary)}
.wb-settings .wb-ilink-qr .t b{color:var(--dsw-alias-label-primary)}
.wb-settings .wb-ilink-sub{color:var(--dsw-alias-label-tertiary)}
.wb-settings .wb-ilink-err{color:var(--dsw-alias-state-error-primary)}
/* main-panel close: returns the sidebar to the chat surface */
.wb-panel-close{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;font-size:18px;line-height:1;color:var(--wb-ink3);z-index:5;flex:none}
.wb-panel-close:hover{background:var(--wb-hover);color:var(--wb-ink)}
/* WeChat iLink channel card */
.wb-ilink{display:flex;flex-direction:column;gap:12px}
.wb-ilink-err{font-size:12px;color:var(--wb-err)}
.wb-ilink-qr{display:flex;flex-direction:column;align-items:center;gap:10px;padding:16px;border:.5px dashed var(--wb-l3);border-radius:var(--wb-r-lg);background:var(--wb-layer2)}
.wb-ilink-qr img{width:200px;height:200px;image-rendering:pixelated;border-radius:10px;background:#fff;padding:6px}
.wb-ilink-qr .t{font-size:12.5px;color:var(--wb-ink2);text-align:center}
.wb-ilink-qr .t b{color:var(--wb-ink);font-weight:500}
.wb-ilink-sub{font-size:11px;color:var(--wb-caption)}
.wb-ilink-cfg{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px}
.wb-ilink-acts{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
`;
    const TAG = 'tomato-work-bridge/panel.css';
    if (typeof document !== 'undefined' && !document.querySelector(`style[data-plugin-css="${TAG}"]`)) {
      const tag = document.createElement('style'); tag.dataset.plugin = 'tomato-work-bridge'; tag.dataset.pluginCss = TAG; tag.textContent = CSS; document.head.appendChild(tag);
    }

    /* ── helpers ── */
    const API = '/api/workbridge';
    const esc = s => String(s ?? '');
    const fmt = n => n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
    const fmtTime = ts => new Date(ts).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
    const jfetch = async (p, opt) => { const r = await fetch(API + p, opt); return r.json(); };
    /* User-facing state, not the descriptor table: what can carry the task, and what cannot.
       The translate seat arrives per render, so it is a parameter. */
    const canB = (t, ok) => ok ? t('facts.yes') : t('facts.no');
    const FolderIcon = ({ size = 16 }) => h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none' }, h('path', { d: 'M2 4.5A1.5 1.5 0 013.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0114 6v5.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 11.5v-7z', stroke: 'currentColor', strokeWidth: 1.2 }));
    const FileIcon = ({ size = 18 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none' }, h('path', { d: 'M5 2.5h6L15 6v11.5H5V2.5z', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }), h('path', { d: 'M11 2.5V6h4', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }));
    const PlusIcon = () => h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none' }, h('path', { d: 'M8 3v10M3 8h10', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }));
    const SendIcon = () => h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none' }, h('path', { d: 'M8 13V3M4 7l4-4 4 4', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }));
    const CloseIcon = () => h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none' }, h('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }));
    const ChevDown = () => h('svg', { width: 13, height: 13, viewBox: '0 0 14 14', fill: 'none' }, h('path', { d: 'M3.5 5.5L7 9l3.5-3.5', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }));
    const CollapseIcon = () => h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('rect', { x: 2.25, y: 3, width: 11.5, height: 10, rx: 2 }), h('path', { d: 'M6 3v10M9.5 6.5L7.5 8l2 1.5' }));
    const AgentWorkIcon = () => h('svg', { width: 20, height: 20, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M10 2.75l1.15 3.1a5.6 5.6 0 003.35 3.35l3.1 1.15-3.1 1.15a5.6 5.6 0 00-3.35 3.35L10 17.95l-1.15-3.1a5.6 5.6 0 00-3.35-3.35l-3.1-1.15 3.1-1.15a5.6 5.6 0 003.35-3.35L10 2.75z' }), h('path', { d: 'M15.5 2v3M14 3.5h3' }));
    const CheckIcon = ({ size = 12 }) => h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M3 8.5l3 3 7-7' }));
    const CopyIcon = () => h('svg', { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round', 'aria-hidden': true }, h('rect', { x: 5.5, y: 5.5, width: 8, height: 8, rx: 1.5 }), h('path', { d: 'M10.5 5.5v-2a1 1 0 00-1-1h-6a1 1 0 00-1 1v6a1 1 0 001 1h2' }));

    /* ── toast singleton ── */
    let toastTimer = null;
    function showToast(msg) {
      let el = document.querySelector('.wb-toast');
      if (!el) { el = document.createElement('div'); el.className = 'wb-toast'; document.body.appendChild(el); }
      el.textContent = msg; el.classList.add('show');
      clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
    }

    /* ── Ticket card ── */
    function Ticket({ t, onCancel }) {
      const [open, setOpen] = useState(!t.settled);
      useEffect(() => { if (t.settled) setOpen(false); }, [t.settled, t.outcome]);
      const stCls = t.outcome === 'success' ? 'ok' : t.outcome === 'error' ? 'err' : t.outcome === 'aborted' ? 'abort' : 'run';
      const stTxt = t.outcome || (t.settled ? t('state.settled') : t('state.running'));
      const title = t.prompt.length > 56 ? t.prompt.slice(0, 56) + '…' : t.prompt;
      const logs = (t.events || []).filter(e => ['step', 'delta', 'error', 'fallback'].includes(e.type));
      const diag = [...(t.events || [])].reverse().find(e => e.type === 'settled')?.diagnosis;
      return h('div', { className: 'wb-ticket' + (open ? ' open' : ''), style: { '--wb-work-color': t._color || 'var(--wb-brand)' } },
        h('div', { className: 'wb-ticket-head', onClick: () => setOpen(o => !o), role: 'button', tabIndex: 0, onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(o => !o); } } },
          h('span', { className: 'wb-ticket-seq' }, '#' + t.id),
          h('span', { className: 'wb-ticket-subj' }, esc(title)),
          h('span', { className: 'wb-ticket-time' }, fmtTime(t.startedAt)),
          h('span', { className: 'wb-chev' }, h(ChevDown))),
        h('div', { className: 'wb-ticket-body' },
          h('div', { className: 'wb-tags' },
            h('span', { className: 'wb-tag transport' }, esc((t.route?.adapter || '').split(' · ')[0] || t._transport || '')),
            t.model ? h('span', { className: 'wb-tag model' }, esc(t.model)) : null,
            h('span', { className: 'wb-tag perm' }, esc(t.permission)),
            h('span', { className: 'wb-tag ' + (t.route?.routeType === 'fallback' ? 'fallback' : 'direct'), title: t.route?.fallbackReason || '' }, t.route?.routeType === 'fallback' ? t('tag.fallback') : t('tag.direct')),
            h('span', { className: 'wb-tag ' + stCls }, stTxt),
            !t.settled ? h('button', { className: 'wb-cancel', onClick: e => { e.stopPropagation(); onCancel(t.id); } }, t('common.cancel')) : null),
          t.attachments?.length ? h('div', { className: 'wb-files' }, t.attachments.map((a, i) => h('span', { key: i, className: 'wb-file-chip' }, esc(a)))) : null,
          h('div', { className: 'wb-log' }, logs.map((e, i) => {
            const cls = e.level || (e.type === 'error' ? 'err' : e.type === 'fallback' ? 'fb' : '');
            const g = e.type === 'error' ? '✗' : e.type === 'fallback' ? '⇢' : e.type === 'delta' ? '▸' : e.level === 'err' ? '✗' : e.level === 'warn' ? '⚠' : '·';
            return h('div', { key: i, className: 'wb-log-ln ' + cls }, h('span', { className: 'g' }, g), h('span', null, esc(e.text || e.message || '')));
          })),
          t.outcome === 'success' && t.result ? h('div', { className: 'wb-out' }, h('div', { className: 'oh', style: { color: 'var(--wb-ok)' } }, t('ticket.result')), esc(t.result)) : null,
          t.outcome === 'error' ? h('div', { className: 'wb-out err' }, h('div', { className: 'oh', style: { color: 'var(--wb-err)' } }, t('ticket.failure')), esc(diag || t('ticket.seeLogs'))) : null,
          t.usage && (t.usage.inputTokens || t.usage.outputTokens || t.usage.modelUsed) ? h('div', { className: 'wb-tele' },
            h('span', null, t('usage.model') + ' ', h('b', null, esc(t.usage.modelUsed || '—'))),
            h('span', null, t('usage.in') + ' ', h('b', null, fmt(t.usage.inputTokens))),
            h('span', null, t('usage.out') + ' ', h('b', null, fmt(t.usage.outputTokens))),
            t.usage.cachedTokens ? h('span', null, t('usage.cached') + ' ', h('b', null, fmt(t.usage.cachedTokens))) : null,
            t.usage.costUsd != null ? h('span', null, '$', h('b', null, t.usage.costUsd.toFixed(4))) : null) : null,
          t.route ? h('details', { className: 'wb-route' }, h('summary', null, t('ticket.route')), h('pre', null, JSON.stringify(t.route, null, 2))) : null));
    }

    /* ── Dir picker modal ── */
    function DirPicker({ t, start, onClose, onPick }) {
      const [data, setData] = useState(null); const [sel, setSel] = useState(null);
      const load = useCallback(async (p) => { const r = await jfetch('/browse-dirs?path=' + encodeURIComponent(p || start || '')); setData(r); setSel(r.dir); }, [start]);
      useEffect(() => { load(); }, [load]);
      useEffect(() => { const f = e => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', f); return () => document.removeEventListener('keydown', f); }, [onClose]);
      if (!data) return h('div', { className: 'wb-mask' }, h('div', { className: 'wb-dialog' }, h('div', { className: 'wb-dir-status' }, t('loading'))));
      const parts = data.dir.split('/').filter(Boolean); let acc = '';
      return h('div', { className: 'wb-mask', onClick: e => { if (e.target === e.currentTarget) onClose(); } },
        h('div', { className: 'wb-dialog', role: 'dialog', 'aria-modal': true },
          h('div', { className: 'wb-dialog-head' }, h('span', { className: 'wb-dialog-title' }, t('dir.title')), h('button', { className: 'wb-dialog-close', onClick: onClose }, h(CloseIcon))),
          h('div', { className: 'wb-dir-crumb' }, parts.map((p, i) => { acc += '/' + p; const path = acc; return h(React.Fragment, { key: i }, i > 0 ? h('span', { className: 'sep' }, '/') : null, h('span', { className: 'crumb', onClick: () => load(path) }, p)); })),
          h('div', { className: 'wb-dir-cols' }, h('div', { className: 'wb-dir-col' },
            h('div', { className: 'wb-dir-row', onClick: () => load(data.parent) }, h('span', { className: 'di' }, h(FolderIcon)), h('span', { className: 'dn' }, '..')),
            data.entries.map(e => h('div', { key: e.path, className: 'wb-dir-row' + (sel === e.path ? ' sel' : ''), onClick: () => { setSel(e.path); load(e.path); } }, h('span', { className: 'di' }, h(FolderIcon)), h('span', { className: 'dn' }, esc(e.name)), h('span', { className: 'dc' }, '›'))))),
          h('div', { className: 'wb-dir-status' }, data.entries.length ? t('dir.count', { count: data.entries.length }) : t('dir.empty')),
          h('div', { className: 'wb-dialog-foot' }, h('button', { className: 'wb-btn wb-btn-outline', onClick: () => load(data.dir.replace(/\/[^/]+$/, '') || '/') }, t('dir.parent')), h('span', { className: 'gap' }), h('button', { className: 'wb-btn wb-btn-outline', onClick: onClose }, t('common.cancel')), h('button', { className: 'wb-btn wb-btn-primary', onClick: () => onPick(sel || data.dir) }, t('dir.open')))));
    }

    /* ── File editor modal ── */
    function FileEditor({ t, work, name, onClose, onSaved }) {
      const [content, setContent] = useState(''); const [size, setSize] = useState(0); const [loaded, setLoaded] = useState(false);
      useEffect(() => { jfetch('/file?id=' + work + '&name=' + encodeURIComponent(name)).then(r => { if (r.error) { showToast(r.error); onClose(); } else { setContent(r.content); setSize(r.size); setLoaded(true); } }); }, [work, name]);
      useEffect(() => { const f = e => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', f); return () => document.removeEventListener('keydown', f); }, [onClose]);
      const save = async () => { const r = await jfetch('/file', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: work, name, content }) }); if (r.error) showToast(r.error); else { showToast(t('file.saved', { name })); onSaved(); onClose(); } };
      return h('div', { className: 'wb-mask', onClick: e => { if (e.target === e.currentTarget) onClose(); } },
        h('div', { className: 'wb-dialog wb-edit-dialog', role: 'dialog', 'aria-modal': true },
          h('div', { className: 'wb-dialog-head' }, h('span', { className: 'wb-edit-name' }, esc(name)), h('span', { className: 'wb-edit-size' }, fmt(size) + 'B'), h('button', { className: 'wb-dialog-close', onClick: onClose }, h(CloseIcon))),
          h('div', { className: 'wb-edit-body' }, loaded ? h('textarea', { className: 'wb-edit-area', value: content, onChange: e => setContent(e.target.value), spellCheck: false, autoFocus: true }) : h('div', { style: { color: 'var(--wb-ink3)' } }, t('loading'))),
          h('div', { className: 'wb-dialog-foot' }, h('button', { className: 'wb-btn wb-btn-outline', onClick: onClose }, t('common.close')), h('button', { className: 'wb-btn wb-btn-primary', onClick: save }, t('file.save')))));
    }

    /* ── Conversation history: one expandable card of recent exchanges ── */
    function HistoryCard({ t, exchanges, open, onToggle }) {
      const list = [...exchanges].reverse();
      return h('div', { className: 'wb-hist' + (open ? ' open' : '') },
        h('div', { className: 'wb-hist-head', role: 'button', tabIndex: 0, onClick: onToggle,
          onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } } },
          h('span', { className: 'wb-hist-title' }, t('ilink.history')),
          h('span', { className: 'wb-hist-n' }, t('ilink.historyCount', { count: exchanges.length })),
          h('span', { className: 'wb-hist-chev' }, h(ChevDown))),
        h('div', { className: 'wb-hist-body' },
          list.length === 0
            ? h('div', { className: 'wb-hist-empty' }, t('ilink.historyEmpty'))
            : list.map((e, i) => h('div', { key: e.at + '-' + i, className: 'wb-ex' },
                h('div', { className: 'wb-ex-head' },
                  h('span', { className: 'who' }, e.sender || '—'),
                  h('span', null, fmtTime(e.at)),
                  h('span', { className: 'wb-ex-tag ' + (e.outcome === 'answered' ? 'ok' : e.outcome === 'failed' ? 'err' : 'mute') },
                    e.outcome === 'answered' ? t('ilink.exAnswered') : e.outcome === 'failed' ? t('ilink.exFailed') : t('ilink.exDropped'))),
                h('div', { className: 'wb-bubble in' }, e.kind === 'non-text' ? t('ilink.exNonText') : esc(e.text)),
                e.reply ? h('div', { className: 'wb-bubble out' }, esc(e.reply)) : null,
                e.error ? h('div', { className: 'wb-ex-err' }, e.error) : null))));
    }

    /* ── WeChat iLink channel card (settings section) ── */
    /* Defaults shown when the profile has not stored its own answer-model route. */
    const ILINK_DEFAULTS = { baseUrl: 'https://bmc-llm-relay.bluemediagroup.cn/v1', model: 'DeepSeek-V4.1-Flash-1017' };
    function ILinkCard({ t }) {
      const [st, setSt] = useState(null);
      const [cfg, setCfg] = useState(null);
      const [bind, setBind] = useState(null);
      const [busy, setBusy] = useState('');
      const [err, setErr] = useState('');
      const [history, setHistory] = useState([]);
      const [histOpen, setHistOpen] = useState(false);

      const loadStatus = useCallback(async () => {
        const r = await jfetch('/ilink').catch(() => null);
        if (r && !r.error) setSt(r);
      }, []);
      const loadCfg = useCallback(async () => {
        const r = await jfetch('/ilink/config').catch(() => null);
        if (r && !r.error) setCfg(r.config || {});
      }, []);
      const loadHistory = useCallback(async () => {
        const r = await jfetch('/ilink/history?limit=50').catch(() => null);
        if (r && !r.error) setHistory(r.exchanges || []);
      }, []);
      useEffect(() => { loadStatus(); loadCfg(); loadHistory(); }, [loadStatus, loadCfg, loadHistory]);
      /* While connected, refresh status and history so new exchanges appear. */
      useEffect(() => {
        if (!st?.connected) return;
        const timer = setInterval(() => { loadStatus(); loadHistory(); }, 8000);
        return () => clearInterval(timer);
      }, [st?.connected, loadStatus, loadHistory]);

      /* QR bind: poll while the dialog is open, then repaint the card's status. */
      async function startBind() {
        setErr(''); setBusy('bind');
        const r = await jfetch('/ilink/bind', { method: 'POST' }).catch(e => ({ error: String(e) }));
        setBusy('');
        if (r.error || r.status === 'failed') { setErr(r.error || t('ilink.qrFailed')); return; }
        setBind(r);
      }
      useEffect(() => {
        if (!bind || bind.status === 'confirmed' || bind.status === 'expired' || bind.status === 'failed') return;
        let alive = true;
        const tick = async () => {
          await new Promise(r => setTimeout(r, 2500));
          if (!alive) return;
          const r = await jfetch('/ilink/bind/poll', { method: 'POST' }).catch(() => null);
          if (!alive || !r) { alive = false; schedulePoll(); return; }
          setBind(next => next ? { ...next, status: r.status, error: r.error } : next);
          if (r.statusResponse) setSt(r.statusResponse);
          if (r.status === 'wait' || r.status === 'scaned') schedulePoll();
        };
        function schedulePoll() { if (alive) void tick(); }
        schedulePoll();
        return () => { alive = false; };
      }, [bind?.status, bind?.qrcode]);
      function closeBind() { setBind(null); loadStatus(); }

      async function unbind() {
        const r = await jfetch('/ilink/unbind', { method: 'POST' }).catch(e => ({ error: String(e) }));
        if (r.error) showToast(r.error); else { setSt(r.statusResponse || null); loadStatus(); showToast(t('ilink.unbound')); }
      }
      async function saveCfg() {
        const r = await jfetch('/ilink/config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cfg) }).catch(e => ({ error: String(e) }));
        if (r.error) showToast(r.error); else { setCfg(r.config || cfg); showToast(t('ilink.modelSaved')); }
      }
      const connected = !!st?.connected;
      const modelLabel = cfg ? `${cfg.model || ILINK_DEFAULTS.model} · ${cfg.hasKey ? t('ilink.keySet') : t('ilink.keyUnset')}` : t('ilink.reading');

      return h('div', { className: 'wb-ilink' },
        /* connection card: status + identity + the bind/unbind action on one row */
        h('div', { className: 'wb-conn-card' },
          h('div', { className: 'wb-conn-row' },
            h('span', { className: 'wb-conn-state' + (connected ? ' on' : '') },
              h('i'), connected ? t('ilink.connected') : t('ilink.disconnected')),
            st && st.answered ? h('span', { className: 'wb-conn-count' }, t('ilink.answered', { count: st.answered })) : null,
            h('span', { className: 'grow' }),
            connected
              ? h('button', { className: 'wb-btn wb-btn-outline', onClick: unbind }, t('ilink.unbind'))
              : h('button', { className: 'wb-btn wb-btn-primary', onClick: startBind, disabled: busy === 'bind' }, busy === 'bind' ? t('ilink.qrLoading') : t('ilink.connect'))),
          connected
            ? h('div', { className: 'wb-conn-meta' }, `bot ${st.botId || '—'} · ${st.userId || '—'}`)
            : h('div', { className: 'wb-conn-hint' }, t('ilink.hint')),
          connected ? h('div', { className: 'wb-conn-hint' }, st.lastAnswerAt ? t('ilink.lastReply', { time: fmtTime(st.lastAnswerAt) }) : t('ilink.noMessages')) : null,
          st?.lastError ? h('div', { className: 'wb-conn-err' }, st.lastError) : null,
          err ? h('div', { className: 'wb-conn-err' }, err) : null),
        /* conversation detail once bound */
        connected ? h(HistoryCard, { t, exchanges: history, open: histOpen, onToggle: () => setHistOpen(o => !o) }) : null,
        h('div', { className: 'wb-ilink-cfg' },
          h('div', { className: 'wb-field' }, h('label', null, t('ilink.model')), h('div', { className: 'wb-field-input' },
            h('input', { value: cfg?.model ?? '', placeholder: ILINK_DEFAULTS.model, onChange: e => setCfg(c => ({ ...(c || {}), model: e.target.value })) }))),
          h('div', { className: 'wb-field' }, h('label', null, t('ilink.baseUrl')), h('div', { className: 'wb-field-input' },
            h('input', { value: cfg?.baseUrl ?? '', placeholder: ILINK_DEFAULTS.baseUrl, onChange: e => setCfg(c => ({ ...(c || {}), baseUrl: e.target.value })) }))),
          h('div', { className: 'wb-field' }, h('label', null, t('ilink.apiKey')), h('div', { className: 'wb-field-input' },
            h('input', { type: 'password', placeholder: cfg?.hasKey ? t('apiKey.savedMask') : t('ilink.keyDefault'), onChange: e => setCfg(c => ({ ...(c || {}), apiKey: e.target.value })) }))),
          h('div', { className: 'wb-field wb-field-wide' }, h('label', null, t('ilink.system')), h('div', { className: 'wb-field-input wb-field-area' },
            h('textarea', { rows: 2, value: cfg?.system ?? '', placeholder: t('ilink.systemPlaceholder'), onChange: e => setCfg(c => ({ ...(c || {}), system: e.target.value })) })))),
        h('div', { className: 'wb-ilink-acts' },
          h('button', { className: 'wb-btn wb-btn-outline', onClick: saveCfg }, t('ilink.saveModel')),
          h('span', { className: 'wb-ilink-sub' }, t('ilink.commandHint'))),
        bind ? h('div', { className: 'wb-ilink-qr' },
          bind.status === 'failed'
            ? [h('div', { className: 't' }, t('ilink.qrFailed')), h('div', { className: 'wb-ilink-err' }, bind.error || ''), h('button', { className: 'wb-btn wb-btn-outline', onClick: closeBind }, t('common.close'))]
            : bind.status === 'expired'
              ? [h('div', { className: 't' }, t('ilink.qrExpired')), h('button', { className: 'wb-btn wb-btn-outline', onClick: startBind }, t('ilink.qrRegenerate'))]
              : bind.status === 'confirmed'
                ? [h('div', { className: 't' }, h('b', null, t('ilink.qrBound'))), h('div', { className: 'wb-ilink-sub' }, modelLabel), h('button', { className: 'wb-btn wb-btn-primary', onClick: closeBind }, t('ilink.qrDone'))]
                : [
                    h('div', { className: 't' }, bind.status === 'scaned' ? h('b', null, t('ilink.qrScanned')) : h('b', null, t('ilink.qrScan'))),
                    h('img', { src: `/api/workbridge/ilink/qr?q=${encodeURIComponent(bind.qrcode)}`, alt: t('ilink.qrAlt'), width: 200, height: 200 }),
                    h('div', { className: 'wb-ilink-sub' }, t('ilink.qrHint')),
                    bind.qrcodeUrl ? h('a', { className: 'wb-ilink-sub', href: bind.qrcodeUrl, target: '_blank', rel: 'noreferrer' }, t('ilink.qrOpen')) : null,
                    h('div', { className: 'wb-ilink-acts' }, h('button', { className: 'wb-btn wb-btn-outline', onClick: closeBind }, t('ilink.qrLater')))]) : null);
    }

    /* ── Settings section: header + the iLink channel, matching the stock
       sections' title/description header and 20px vertical rhythm ── */
    function ILinkSettingsSection({ t }) {
      return h('div', { className: 'wb-root wb-settings' },
        h('div', { className: 'wb-channel' },
          h('section', { className: 'wb-sec-head' },
            h('h3', { className: 'wb-sec-title' }, t('ilink.sectionTitle')),
            h('p', { className: 'wb-sec-desc' }, t('ilink.sectionDesc'))),
          h(ILinkCard, { t })));
    }

    /* Brand assets are served by the Host from the plugin's local SVG bundle. */
    function WorkIcon({ desc }) {
      if (!desc?.id || !desc.icon) return null;
      return h('img', { className: 'wb-work-icon', src: `/api/workbridge/icon?id=${encodeURIComponent(desc.id)}`, alt: '', 'aria-hidden': true, draggable: false });
    }

    /* ── Main panel: the Work Autoswap ticket board ── */
    function InstallGuide({ t, desc, job, onStart, onCancel, onCopy }) {
      if (!desc.install) return null;
      const running = job?.status === 'running';
      const done = job?.status === 'done';
      const failed = job?.status === 'error';
      const labels = [t('install.progressEnv'), t('install.progressInstall'), t('install.progressVerify')];
      const title = done ? t('install.doneTitle') : failed ? t('install.errorTitle') : running ? t('install.runningTitle') : t('install.agentTitle');
      const detail = done ? t('install.doneDesc') : failed ? job.error : running ? (job.activity || t('install.runningDesc', { name: job.installerName || 'Agent Work' })) : t('install.agentDesc');
      return h('section', { className: 'wb-install-view', 'aria-labelledby': 'wb-install-title' },
        h('div', { className: 'wb-install-inner' },
          h('div', { className: 'wb-install-heading' },
            h('div', { className: 'wb-install-glyph' }, h(WorkIcon, { desc })),
            h('div', { className: 'wb-install-heading-text' },
              h('div', { className: 'wb-install-eyebrow' }, t('install.eyebrow')),
              h('h2', { className: 'wb-install-title', id: 'wb-install-title' }, t('install.title', { name: desc.name })),
              h('p', { className: 'wb-install-subtitle' }, t('install.subtitle'))),
            h('span', { className: 'wb-install-pill' }, job?.installerName || 'Agent Work')),
          h('div', { className: 'wb-agent-card' + (failed ? ' has-error' : ''), 'aria-live': 'polite' },
            h('div', { className: 'wb-agent-intro' },
              h('div', { className: 'wb-agent-icon' }, h(AgentWorkIcon)),
              h('div', { className: 'wb-agent-copy' },
                h('div', { className: 'wb-agent-title' }, title),
                h('div', { className: 'wb-agent-desc' }, detail)),
              h('div', { className: 'wb-install-actions' },
                running && job.taskId ? h('button', { className: 'wb-btn wb-btn-outline wb-install-cancel', onClick: onCancel }, t('install.cancel')) : null,
                !done ? h('button', { className: 'wb-btn wb-btn-primary wb-install-action', disabled: running, onClick: onStart }, running ? t('install.runningAction') : failed ? t('install.retry') : t('install.start')) : null)),
            job ? h('ol', { className: 'wb-install-progress' }, labels.map((label, index) => {
              const complete = done || index < job.step;
              const active = running && index === job.step;
              const stopped = failed && index === job.step;
              return h('li', { key: label, className: 'wb-install-step' + (complete ? ' done' : active ? ' active' : stopped ? ' stopped' : '') },
                h('span', { className: 'wb-install-step-mark' }, complete ? h(CheckIcon) : active ? h('span', { className: 'wb-install-spinner' }) : stopped ? '!' : index + 1),
                h('span', null, label));
            })) : null,
            h('div', { className: 'wb-agent-note' }, t('install.securityNote'))),
          h('div', { className: 'wb-manual' },
            h('div', null, h('div', { className: 'wb-manual-title' }, t('install.manualTitle')), h('div', { className: 'wb-manual-desc' }, t('install.manualDesc'))),
            h('div', { className: 'wb-manual-steps' },
              h('div', { className: 'wb-manual-step' }, h('span', { className: 'wb-manual-index' }, '01'), h('div', null,
                h('div', { className: 'wb-manual-label' }, t('install.prepare')),
                h('div', { className: 'wb-manual-hint' }, t('install.prepareHint')))),
              h('div', { className: 'wb-manual-step' }, h('span', { className: 'wb-manual-index' }, '02'), h('div', null,
                h('div', { className: 'wb-manual-label' }, t('install.runCommand')),
                h('div', { className: 'wb-command' }, h('code', null, desc.install.command), h('button', { className: 'wb-copy-btn', title: t('install.copy'), 'aria-label': t('install.copy'), onClick: () => onCopy(desc.install.command) }, h(CopyIcon))))),
              h('div', { className: 'wb-manual-step' }, h('span', { className: 'wb-manual-index' }, '03'), h('div', null,
                h('div', { className: 'wb-manual-label' }, t('install.verify')),
                h('div', { className: 'wb-manual-hint' }, t('install.verifyHint')),
                h('div', { className: 'wb-command' }, h('code', null, desc.install.verify), h('button', { className: 'wb-copy-btn', title: t('install.copy'), 'aria-label': t('install.copy'), onClick: () => onCopy(desc.install.verify) }, h(CopyIcon)))))),
            h('a', { className: 'wb-install-doc', href: desc.install.docs, target: '_blank', rel: 'noreferrer' }, t('install.docs')))));
    }

    function AuthGuide({ t, desc, cfg, job, onStart, onCancel, onRefresh, onConnect, onCopy }) {
      const [credential, setCredential] = useState('');
      const [endpoint, setEndpoint] = useState(cfg.baseUrl || '');
      const [saving, setSaving] = useState(false);
      if (!desc.login) return null;
      const official = desc.transport === 'cli' && !!desc.login.command;
      const needsEndpoint = desc.transport === 'http' && desc.auth?.type === 'bearer';
      const field = desc.login.field || 'apiKey';
      const waiting = official && job?.status === 'waiting';
      const failed = official && job?.status === 'error';
      const title = waiting ? t('auth.waitingTitle') : failed ? t('auth.errorTitle') : t('auth.officialTitle');
      const detail = waiting ? t('auth.waitingDesc') : failed ? job.error : t('auth.officialDesc');
      const connect = async () => {
        const value = credential.trim();
        if (!value || saving || (needsEndpoint && !endpoint.trim())) return;
        setSaving(true);
        const ok = await onConnect(value, field, needsEndpoint ? endpoint.trim() : '');
        if (ok) setCredential('');
        setSaving(false);
      };
      const refresh = h('button', { className: 'wb-auth-refresh', onClick: onRefresh }, waiting ? h('span', { className: 'wb-install-spinner' }) : null, t('auth.refresh'));
      const docs = desc.login.docs ? h('a', { className: 'wb-install-doc', href: desc.login.docs, target: '_blank', rel: 'noreferrer' }, t('auth.docs')) : null;
      return h('section', { className: 'wb-install-view', 'aria-labelledby': 'wb-auth-title' },
        h('div', { className: 'wb-install-inner' },
          h('div', { className: 'wb-install-heading' },
            h('div', { className: 'wb-install-glyph' }, h(WorkIcon, { desc })),
            h('div', { className: 'wb-install-heading-text' },
              h('div', { className: 'wb-install-eyebrow' }, t(official ? 'auth.eyebrow' : 'auth.toolbar')),
              h('h2', { className: 'wb-install-title', id: 'wb-auth-title' }, t('auth.title', { name: desc.name })),
              h('p', { className: 'wb-install-subtitle' }, t(official ? 'auth.subtitle' : 'auth.httpSubtitle'))),
            h('span', { className: 'wb-install-pill' }, t('auth.pill'))),
          official ? h('div', { className: 'wb-agent-card' + (failed ? ' has-error' : ''), 'aria-live': 'polite' },
            h('div', { className: 'wb-agent-intro' },
              h('div', { className: 'wb-agent-icon' }, waiting ? h('span', { className: 'wb-install-spinner' }) : h(WorkIcon, { desc })),
              h('div', { className: 'wb-agent-copy' }, h('div', { className: 'wb-agent-title' }, title), h('div', { className: 'wb-agent-desc' }, detail)),
              h('div', { className: 'wb-install-actions' },
                waiting ? h('button', { className: 'wb-btn wb-btn-outline wb-install-cancel', onClick: onCancel }, t('auth.cancel')) : null,
                h('button', { className: 'wb-btn wb-btn-primary wb-install-action', disabled: waiting, onClick: onStart }, waiting ? t('auth.waitingAction') : failed ? t('auth.retry') : t('auth.start')))),
            h('div', { className: 'wb-manual-step wb-auth-command-row' },
              h('span', { className: 'wb-manual-index' }, '01'),
              h('div', null,
                h('div', { className: 'wb-manual-label' }, t('auth.manual')),
                desc.login.followUp ? h('div', { className: 'wb-manual-hint' }, t('auth.followUp', { command: desc.login.followUp })) : null,
                h('div', { className: 'wb-command' }, h('code', null, desc.login.command), h('button', { className: 'wb-copy-btn', title: t('install.copy'), 'aria-label': t('install.copy'), onClick: () => onCopy(desc.login.command) }, h(CopyIcon))))),
            h('div', { className: 'wb-agent-note' }, refresh, h('div', null, docs))) : null,
          h('div', { className: 'wb-manual' },
            h('div', null,
              h('div', { className: 'wb-manual-title' }, t(official ? 'auth.keyTitle' : 'auth.httpKeyTitle')),
              h('div', { className: 'wb-manual-desc' }, t('auth.keyDesc'))),
            h('div', { className: 'wb-auth-card' },
              needsEndpoint ? h('div', { className: 'wb-auth-endpoint' },
                h('label', { className: 'wb-manual-label', htmlFor: 'wb-auth-endpoint' }, t('auth.baseUrl')),
                h('input', { id: 'wb-auth-endpoint', className: 'wb-auth-input', type: 'url', value: endpoint, placeholder: t('auth.baseUrlPlaceholder'), autoComplete: 'off', spellCheck: false, onChange: event => setEndpoint(event.target.value) })) : null,
              h('label', { className: 'wb-manual-label', htmlFor: 'wb-auth-key' }, t('auth.keyLabel', { env: desc.login.env || desc.auth?.envKey || 'API_KEY' })),
              h('div', { className: 'wb-auth-key-row' },
                h('input', { id: 'wb-auth-key', className: 'wb-auth-input', type: 'password', value: credential, placeholder: t('auth.keyPlaceholder'), autoComplete: 'off', spellCheck: false, onChange: event => setCredential(event.target.value), onKeyDown: event => { if (event.key === 'Enter') connect(); } }),
                h('button', { className: 'wb-btn wb-btn-primary', disabled: saving || !credential.trim() || (needsEndpoint && !endpoint.trim()), onClick: connect }, saving ? t('auth.connecting') : t('auth.connect'))),
              h('div', { className: 'wb-auth-foot' }, h('span', null, t('auth.keyNote')), desc.login.keyUrl ? h('a', { href: desc.login.keyUrl, target: '_blank', rel: 'noreferrer' }, t('auth.keyLink')) : null))),
          !official ? h('div', { className: 'wb-agent-note' }, refresh, h('div', null, docs)) : null));
    }

    function GuiGuide({ t, desc, app, onOpen, onConfirm, onRefresh, onBack }) {
      const [busy, setBusy] = useState('');
      const absent = app?.status === 'absent';
      const confirmed = app?.status === 'gui-confirmed';
      const title = absent ? t('gui.absentTitle') : confirmed ? t('gui.confirmedTitle') : t('gui.availableTitle');
      const detail = absent ? t('gui.absentDesc') : confirmed ? t('gui.confirmedDesc') : t('gui.availableDesc');
      const run = async (action, callback) => {
        if (busy) return;
        setBusy(action);
        try { await callback(); } finally { setBusy(''); }
      };
      const refresh = h('button', { className: 'wb-auth-refresh', disabled: !!busy, onClick: () => run('refresh', onRefresh) }, busy === 'refresh' ? h('span', { className: 'wb-install-spinner' }) : null, t('auth.refresh'));
      const steps = [['01', t('gui.stepOpen')], ['02', t('gui.stepLogin')], ['03', t('gui.stepConfirm')]];
      return h('section', { className: 'wb-install-view', 'aria-labelledby': 'wb-gui-title' },
        h('div', { className: 'wb-install-inner' },
          h('div', { className: 'wb-install-heading' },
            h('div', { className: 'wb-install-glyph' }, h(WorkIcon, { desc })),
            h('div', { className: 'wb-install-heading-text' },
              h('div', { className: 'wb-install-eyebrow' }, t('gui.eyebrow')),
              h('h2', { className: 'wb-install-title', id: 'wb-gui-title' }, t('gui.title', { name: desc.name })),
              h('p', { className: 'wb-install-subtitle' }, t('gui.subtitle'))),
            h('span', { className: 'wb-install-pill' }, t('gui.pill'))),
          h('div', { className: 'wb-agent-card', 'aria-live': 'polite' },
            h('div', { className: 'wb-agent-intro' },
              h('div', { className: 'wb-agent-icon' }, h(WorkIcon, { desc })),
              h('div', { className: 'wb-agent-copy' }, h('div', { className: 'wb-agent-title' }, title), h('div', { className: 'wb-agent-desc' }, detail)),
              h('div', { className: 'wb-install-actions' },
                absent ? refresh : h('button', { className: 'wb-btn wb-btn-primary wb-install-action', disabled: !!busy, onClick: () => run('open', onOpen) }, busy === 'open' ? t('gui.opening') : confirmed ? t('gui.reopen') : t('gui.open')),
                !absent ? h('button', { className: 'wb-btn wb-btn-outline', disabled: !!busy, onClick: () => run('confirm', () => onConfirm(!confirmed)) }, busy === 'confirm' ? t('gui.confirming') : confirmed ? t('gui.revoke') : t('gui.confirm')) : null,
                confirmed && onBack ? h('button', { className: 'wb-btn wb-btn-outline', disabled: !!busy, onClick: onBack }, t('gui.back')) : null)),
            h('div', { className: 'wb-manual' }, steps.map(([index, text]) => h('div', { className: 'wb-manual-step', key: index },
              h('span', { className: 'wb-manual-index' }, index),
              h('div', { className: 'wb-manual-label' }, text)))),
            h('div', { className: 'wb-agent-note' }, !absent ? refresh : null, h('div', null, t('gui.executionNote'))))));
    }

    function WorkBridgePanel({ t }) {
      const [descriptors, setDescriptors] = useState([]);
      const [apps, setApps] = useState([]);
      const [work, setWork] = useState('claude-code');
      const [cfg, setCfg] = useState({});
      const [desc, setDesc] = useState(null);
      const [app, setApp] = useState(null);
      const [workLoading, setWorkLoading] = useState(true);
      const [workError, setWorkError] = useState(false);
      const [sessions, setSessions] = useState([]);
      const [openSess, setOpenSess] = useState(null);
      const [sessTasks, setSessTasks] = useState([]);
      const [liveTasks, setLiveTasks] = useState({});
      const [changed, setChanged] = useState([]);
      const [usage, setUsage] = useState(null);
      const [draft, setDraft] = useState('');
      const [attach, setAttach] = useState([]);
      const [fault, setFault] = useState('');
      const [showFault, setShowFault] = useState(false);
      const [dirOpen, setDirOpen] = useState(false);
      const [editFile, setEditFile] = useState(null);
      const [conn, setConn] = useState(true);
      const [rosterCollapsed, setRosterCollapsed] = useState(false);
      const [guiManage, setGuiManage] = useState(false);
      const [installJobs, setInstallJobs] = useState({});
      const [authJobs, setAuthJobs] = useState({});
      const draftRef = useRef(null);
      const fileRef = useRef(null);
      const cardRef = useRef(null);
      const workRef = useRef(work); workRef.current = work;
      const openSessRef = useRef(openSess); openSessRef.current = openSess;
      const mergeInstallJob = useCallback(job => {
        setInstallJobs(jobs => {
          const current = jobs[job.work];
          if (current?.updatedAt && job.updatedAt && current.updatedAt > job.updatedAt) return jobs;
          return { ...jobs, [job.work]: job };
        });
      }, []);
      const mergeAuthJob = useCallback(job => {
        setAuthJobs(jobs => {
          const current = jobs[job.work];
          if (current?.updatedAt && job.updatedAt && current.updatedAt > job.updatedAt) return jobs;
          return { ...jobs, [job.work]: job };
        });
      }, []);
      const startAuth = async id => {
        setAuthJobs(jobs => ({ ...jobs, [id]: { status: 'waiting', work: id, error: null } }));
        const r = await jfetch('/auth/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }).catch(error => ({ error: error.message }));
        if (r.job) mergeAuthJob(r.job);
        else {
          const message = r.error || t('auth.requestFailed');
          setAuthJobs(jobs => ({ ...jobs, [id]: { status: 'error', work: id, error: message } }));
          showToast(message);
        }
      };
      const cancelAuth = async id => {
        const r = await jfetch('/auth/cancel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }).catch(error => ({ error: error.message }));
        if (r.job) mergeAuthJob(r.job);
        else showToast(r.error || t('auth.requestFailed'));
      };

      const startInstall = async id => {
        setInstallJobs(jobs => ({ ...jobs, [id]: { status: 'running', step: 0, work: id, error: null } }));
        const r = await jfetch('/install', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }).catch(error => ({ error: error.message }));
        if (r.job) mergeInstallJob(r.job);
        else {
          const message = r.error || t('install.requestFailed');
          setInstallJobs(jobs => ({ ...jobs, [id]: { status: 'error', step: 0, work: id, error: message } }));
          showToast(message);
        }
      };
      const cancelInstall = async id => {
        const taskId = installJobs[id]?.taskId;
        if (!taskId) return;
        const r = await jfetch('/cancel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ taskId }) }).catch(error => ({ error: error.message }));
        showToast(r.error || t('install.cancelSent'));
      };
      const copyCommand = async command => {
        try { await navigator.clipboard.writeText(command); showToast(t('install.copied')); }
        catch { showToast(t('install.copyFailed')); }
      };

      const loadWork = useCallback(async (id) => {
        const r = await jfetch('/work?id=' + id).catch(() => null);
        if (workRef.current !== id) return r;
        if (!r || r.error) {
          if (r?.error) showToast(r.error);
          setApp(null); setCfg({}); setDesc(null); setWorkError(true); setWorkLoading(false);
          return r;
        }
        /* A response without these fields must not blank the board: keep the
           last good values instead of storing undefined into state. */
        setApp(r.app ?? null); setCfg(r.config ?? {}); setDesc(r.descriptor ?? null);
        setWorkError(false); setWorkLoading(false);
        return r;
      }, []);
      const loadSessions = useCallback(async (id) => { const r = await jfetch('/sessions?work=' + id).catch(() => null); setSessions(r?.sessions || []); }, []);
      const loadChanged = useCallback(async (id) => { const r = await jfetch('/changed-files?id=' + id).catch(() => null); setChanged(r?.files || []); }, []);
      const loadUsage = useCallback(async () => { const r = await jfetch('/usage').catch(() => null); setUsage(r?.byApp || {}); }, []);
      const loadApps = useCallback(async () => { const r = await jfetch('/apps').catch(() => null); setApps(r?.apps || []); }, []);
      const loadInstallations = useCallback(async () => {
        const r = await jfetch('/installations').catch(() => null);
        if (!r?.jobs) return;
        setInstallJobs(current => {
          const next = { ...current };
          for (const job of r.jobs) {
            const existing = next[job.work];
            if (!existing?.updatedAt || !job.updatedAt || job.updatedAt >= existing.updatedAt) next[job.work] = job;
          }
          return next;
        });
        if (r.jobs.some(job => job.status === 'done')) {
          loadApps();
          if (r.jobs.some(job => job.work === workRef.current && job.status === 'done')) loadWork(workRef.current);
        }
      }, [loadApps, loadWork]);
      const loadAuthJobs = useCallback(async () => {
        const r = await jfetch('/auth').catch(() => null);
        if (!r?.jobs) return;
        setAuthJobs(current => {
          const next = { ...current };
          const received = new Set(r.jobs.map(job => job.work));
          for (const [id, job] of Object.entries(next)) if (job.status === 'waiting' && !received.has(id)) delete next[id];
          for (const job of r.jobs) {
            const existing = next[job.work];
            if (!existing?.updatedAt || !job.updatedAt || job.updatedAt >= existing.updatedAt) next[job.work] = job;
          }
          return next;
        });
        if (r.jobs.some(job => job.status === 'done')) {
          loadApps();
          if (r.jobs.some(job => job.work === workRef.current && job.status === 'done')) loadWork(workRef.current);
        }
      }, [loadApps, loadWork]);
      const enterSession = useCallback(async (sid) => {
        setOpenSess(sid);
        const r = await jfetch('/session?id=' + sid).catch(() => null);
        if (!r || r.error) { if (r?.error) showToast(r.error); return; }
        setSessTasks(r.tasks || []);
      }, []);

      useEffect(() => {
        jfetch('/descriptors').catch(() => null).then(r => setDescriptors(r?.descriptors || []));
        loadApps();
        loadInstallations();
        loadAuthJobs();
      }, []);
      useEffect(() => { setWorkLoading(true); setWorkError(false); loadWork(work); loadSessions(work); loadChanged(work); loadUsage(); setOpenSess(null); setSessTasks([]); setGuiManage(false); }, [work]);

      /* SSE */
      useEffect(() => {
        const es = new EventSource(API + '/events');
        es.onopen = () => { setConn(true); loadInstallations(); loadAuthJobs(); };
        es.onerror = () => setConn(false);
        es.onmessage = e => {
          const ev = JSON.parse(e.data);
          if (ev.type === 'install') {
            mergeInstallJob(ev.job);
            if (ev.job.status === 'done') {
              loadApps();
              if (ev.work === workRef.current) loadWork(ev.work);
            }
            return;
          }
          if (ev.type === 'auth') {
            mergeAuthJob(ev.job);
            if (ev.job.status === 'done') {
              loadApps();
              if (ev.work === workRef.current) loadWork(ev.work);
            }
            return;
          }
          if (ev.work !== workRef.current) return;
          if (ev.type === 'created') {
            setLiveTasks(m => ({ ...m, [ev.taskId]: { id: ev.taskId, app: ev.work, prompt: ev.prompt, model: ev.model, permission: ev.permission, outcome: null, settled: false, startedAt: ev.ts, events: [], usage: {}, route: { routeType: 'direct' }, attachments: ev.attachments || [], _transport: ev.transport, _color: (descriptors.find(d => d.id === ev.work) || {}).color } }));
            loadSessions(workRef.current);
            if (openSessRef.current && ev.sessionId === openSessRef.current) enterSession(openSessRef.current);
          } else {
            setLiveTasks(m => {
              const t = m[ev.taskId]; if (!t) return m;
              const nt = { ...t, events: [...t.events, ev] };
              if (ev.type === 'usage') nt.usage = ev.usage;
              if (ev.type === 'fallback') nt.route = { ...nt.route, routeType: 'fallback', fallbackReason: ev.reason };
              if (ev.type === 'settled') { nt.settled = true; nt.outcome = ev.outcome; nt.usage = ev.usage; nt.route = ev.route; nt.result = ev.result; }
              return { ...m, [ev.taskId]: nt };
            });
            if (ev.type === 'settled') { loadUsage(); loadChanged(workRef.current); loadSessions(workRef.current); if (openSessRef.current) enterSession(openSessRef.current); }
          }
        };
        return () => es.close();
      }, [descriptors, loadInstallations, loadAuthJobs, mergeInstallJob, mergeAuthJob]);

      const rosterDesc = descriptors.find(d => d.id === work);
      const curDesc = rosterDesc ? { ...rosterDesc, ...(desc?.id === work ? desc : {}) } : (desc || {});
      const curColor = curDesc.color || '#FF2828';
      const showInstall = !workLoading && !workError && app?.status === 'absent' && curDesc.transport === 'cli';
      const installJob = installJobs[work]?.status === 'done' && app?.status === 'absent' ? null : installJobs[work];
      const showAuth = !workLoading && !workError && ((app?.status === 'not-logged-in' && curDesc.transport === 'cli' && !!curDesc.login)
        || (['not-logged-in', 'absent'].includes(app?.status) && curDesc.transport === 'http' && !!curDesc.login));
      const showGui = !workLoading && !workError && curDesc.transport === 'gui' && (app?.status !== 'gui-confirmed' || guiManage);
      const authJob = authJobs[work]?.status === 'done' && app?.status === 'not-logged-in' ? null : authJobs[work];
      const wsLabel = (cfg.workspace || '').split('/').filter(Boolean).slice(-2).join('/') || t('ws.choose');
      const workStatusText = (status, transport) => status === 'ready' ? t('status.ready') : status === 'not-logged-in' ? t('status.notLoggedIn') : status === 'gui-only' ? t('status.guiOnly') : status === 'gui-confirmed' ? t('status.guiConfirmed') : transport === 'http' ? t('status.notConfigured') : t('status.absent');

      const connectWithKey = async (value, field, baseUrl) => {
        const id = work;
        const r = await jfetch('/config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, [field]: value, ...(baseUrl ? { baseUrl } : {}) }) }).catch(error => ({ error: error.message }));
        if (!r.config) { showToast(r.error || t('auth.requestFailed')); return false; }
        if (workRef.current === id) setCfg(r.config);
        showToast(t('auth.saved'));
        await loadApps();
        if (workRef.current !== id) return true;
        const next = await loadWork(id);
        if (next?.app?.status !== 'ready') { showToast(next?.app?.note || t('auth.notConnected')); return false; }
        return true;
      };

      const openGui = async id => {
        const r = await jfetch('/gui/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }).catch(error => ({ error: error.message }));
        if (r.error) { showToast(r.error || t('gui.requestFailed')); return false; }
        showToast(t('gui.opened'));
        return true;
      };
      const confirmGui = async (id, confirmed) => {
        const r = await jfetch('/gui/confirm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, confirmed }) }).catch(error => ({ error: error.message }));
        if (!r.app) { showToast(r.error || t('gui.requestFailed')); return false; }
        if (workRef.current === id) { setApp(r.app); setCfg(r.config || {}); if (confirmed) setGuiManage(false); }
        await loadApps();
        showToast(t(confirmed ? 'gui.confirmed' : 'gui.revoked'));
        return true;
      };

      const saveCfg = async (patch, silent) => { const r = await jfetch('/config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: work, ...patch }) }); if (r.config) { setCfg(r.config); if (!silent) showToast(t('config.saved')); } };
      const syncModels = async () => { showToast(t('models.syncing')); const r = await jfetch('/models/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: work }) }); if (r.error) showToast(t('models.syncFailed', { error: r.error })); else { setCfg(c => ({ ...c, models: r.models, syncedAt: Date.now() })); showToast(t('models.synced', { count: r.count || 0 })); } };
      const cancelTask = async id => { await jfetch('/cancel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ taskId: id }) }); showToast(t('cancel.sent')); };

      const uploadFiles = async files => {
        for (const f of files) {
          if (f.size > 10 * 1048576) { showToast(t('upload.tooLarge', { name: f.name })); continue; }
          const tmp = { name: f.name, size: f.size, uploading: true };
          setAttach(a => [...a, tmp]);
          try {
            const buf = await f.arrayBuffer();
            const r = await fetch(API + '/upload?id=' + work + '&name=' + encodeURIComponent(f.name), { method: 'POST', body: buf }).then(r => r.json());
            if (r.error) { showToast(r.error); setAttach(a => a.filter(x => x !== tmp)); }
            else { setAttach(a => a.map(x => x === tmp ? { name: r.name, size: r.size, uploading: false } : x)); showToast(t('upload.done', { name: r.name })); loadChanged(work); }
          } catch (e) { showToast(t('upload.failed', { error: e.message })); setAttach(a => a.filter(x => x !== tmp)); }
        }
      };
      const send = async () => {
        const prompt = draft.trim(); const ready = attach.filter(a => !a.uploading).map(a => a.name);
        if (!prompt && !ready.length) return showToast(t('dispatch.empty'));
        if (attach.some(a => a.uploading)) return showToast(t('dispatch.uploading'));
        if (app?.status === 'not-logged-in') return showToast(t('dispatch.notLoggedIn', { name: curDesc.name }));
        if (app?.status === 'absent') return showToast(t('dispatch.absent', { name: curDesc.name }));
        const modelEl = document.querySelector('.wb-model-select');
        const r = await jfetch('/dispatch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ app: work, prompt, model: modelEl && !modelEl.disabled ? modelEl.value : null, fault: fault || null, sessionId: openSess, attachments: ready }) });
        if (r.error) showToast(r.error); else { setDraft(''); setAttach([]); if (draftRef.current) draftRef.current.style.height = 'auto'; }
      };

      /* tickets to show: session detail OR live tasks for this work */
      const tickets = openSess ? sessTasks.map(t => ({ ...t, _color: curColor, _transport: curDesc.transport })) : Object.values(liveTasks).filter(t => t.app === work).sort((a, b) => b.id - a.id).map(t => ({ ...t, _color: curColor }));
      const sessTitle = openSess ? (sessions.find(s => s.id === openSess)?.title || t('session.untitled')) : t('session.new');

      const modelOptions = [];
      if (cfg.aliases) for (const [a, r] of Object.entries(cfg.aliases)) if (r) modelOptions.push({ v: a, l: a + ' → ' + r });
      for (const m of cfg.models || []) if (!(cfg.aliases && Object.values(cfg.aliases).includes(m))) modelOptions.push({ v: m, l: m });

      return h('div', { className: 'wb-root', style: { '--wb-work-color': curColor } },
        h('div', { className: 'wb-body' + (rosterCollapsed ? ' roster-collapsed' : '') + (workLoading || workError || showInstall || showAuth || showGui ? ' install-mode' : '') },
          /* roster */
          h('aside', { className: 'wb-roster' },
            h('div', { className: 'wb-roster-head' },
              h('div', { className: 'wb-roster-heading' }, h('span', { className: 'wb-roster-title' }, t('roster.title')), h('span', { className: 'n' }, t('roster.available', { count: apps.filter(a => a.status === 'ready').length }))),
              h('button', { className: 'wb-collapse-btn', onClick: () => setRosterCollapsed(value => !value), title: rosterCollapsed ? t('roster.expand') : t('roster.collapse'), 'aria-label': rosterCollapsed ? t('roster.expand') : t('roster.collapse'), 'aria-expanded': !rosterCollapsed }, h(CollapseIcon))),
            h('div', { className: 'wb-work-list' }, descriptors.map(d => {
              const a = apps.find(x => x.id === d.id) || {};
              const status = a.status || 'absent';
              const statusText = workStatusText(status, d.transport);
              return h('button', { key: d.id, className: 'wb-work status-' + status + (work === d.id ? ' on' : ''), style: { '--wb-work-color': d.color }, onClick: () => setWork(d.id), title: d.name + ' · ' + statusText, 'aria-label': d.name + ' · ' + statusText, 'aria-pressed': work === d.id },
                h('div', { className: 'wb-work-glyph' }, h(WorkIcon, { desc: d })),
                h('div', { className: 'wb-work-info' }, h('div', { className: 'wb-work-name' }, d.name),
                  h('div', { className: 'wb-work-meta' }, h('span', { className: 'wb-transport ' + d.transport }, d.transport), h('span', { className: 'wb-dot ' + status }), h('span', null, statusText))));
            }))),
          /* tickets center */
          h('section', { className: 'wb-tickets' },
            h('div', { className: 'wb-tickets-head' },
              h('button', { className: 'wb-ws', onClick: () => setDirOpen(true), title: cfg.workspace || '' }, h(FolderIcon), h('span', { className: 'pth' }, wsLabel), h('span', { className: 'cv' }, '▾')),
              h('select', { className: 'wb-mobile-work', value: work, onChange: event => setWork(event.target.value), 'aria-label': t('roster.mobileLabel') }, descriptors.map(d => {
                const status = apps.find(a => a.id === d.id)?.status || 'absent';
                return h('option', { key: d.id, value: d.id }, d.name + ' · ' + workStatusText(status, d.transport));
              })),
              h('div', { className: 'wb-tickets-title' }, showInstall ? t('install.toolbar') : showAuth ? t('auth.toolbar') : showGui ? t('gui.toolbar') : esc(sessTitle), openSess && !showInstall && !showAuth && !showGui ? h('span', { className: 'mt' }, t('session.tasks', { count: sessTasks.length })) : null),
              openSess && !showInstall && !showAuth && !showGui ? h('button', { className: 'wb-back', onClick: () => { setOpenSess(null); setSessTasks([]); } }, t('session.back')) : null,
              h('span', { className: 'wb-conn' + (conn ? '' : ' off') }, h('i'), conn ? t('conn.live') : t('conn.retrying')),
              h(PanelClose, { t })),
            workLoading || workError ? h('section', { className: 'wb-install-view wb-loading-page', role: 'status', 'aria-live': 'polite' },
              h('div', { className: 'wb-loading-card' },
                h(WorkIcon, { desc: curDesc }),
                h('div', { className: 'wb-loading-eyebrow' }, t('work.loadingEyebrow')),
                h('h2', { className: 'wb-loading-title' }, workError ? t('work.errorTitle') : t('work.loadingTitle', { name: curDesc.name })),
                h('p', { className: 'wb-loading-subtitle' }, workError ? t('work.loadFailed') : t('work.loadingSubtitle')),
                workError
                  ? h('button', { className: 'wb-btn wb-btn-outline wb-loading-action', onClick: () => { setWorkLoading(true); setWorkError(false); loadWork(work); } }, t('auth.refresh'))
                  : h('div', { className: 'wb-loading-line', 'aria-hidden': 'true' })))
              : showInstall ? h(InstallGuide, { t, desc: curDesc, job: installJob, onStart: () => startInstall(work), onCancel: () => cancelInstall(work), onCopy: copyCommand })
                : showAuth ? h(AuthGuide, { key: work, t, desc: curDesc, cfg, job: authJob, onStart: () => startAuth(work), onCancel: () => cancelAuth(work), onRefresh: () => { setWorkLoading(true); loadApps(); loadWork(work); }, onConnect: connectWithKey, onCopy: copyCommand })
                : showGui ? h(GuiGuide, { key: work, t, desc: curDesc, app, onOpen: () => openGui(work), onConfirm: confirmed => confirmGui(work, confirmed), onRefresh: () => { setWorkLoading(true); loadApps(); loadWork(work); }, onBack: () => setGuiManage(false) })
                : h(React.Fragment, null,
            h('div', { className: 'wb-ticket-scroll' },
              tickets.length ? tickets.map(t => h(Ticket, { key: t.id, t, onCancel: cancelTask }))
                : h('div', { className: 'wb-empty' }, h('div', { className: 'eg' }, h(WorkIcon, { desc: curDesc })), h('div', null, t('empty.give'), ' ', h('b', null, curDesc.name || t('empty.currentWork')), ' ', t('empty.task'), h('br'), t('empty.rule')))),
            /* composer */
            h('div', { className: 'wb-composer' },
              h('div', { className: 'wb-composer-card', ref: cardRef,
                onDragOver: e => { e.preventDefault(); cardRef.current?.classList.add('dragover'); },
                onDragLeave: e => { e.preventDefault(); cardRef.current?.classList.remove('dragover'); },
                onDrop: e => { e.preventDefault(); cardRef.current?.classList.remove('dragover'); if (e.dataTransfer?.files?.length) uploadFiles([...e.dataTransfer.files]); } },
                attach.length ? h('div', { className: 'wb-attach-rail' }, attach.map((a, i) => h('div', { key: i, className: 'wb-attach' + (a.uploading ? ' uploading' : '') }, h('span', { className: 'an' }, esc(a.name)), h('span', { className: 'ab' }, a.uploading ? t('upload.uploading') : fmt(a.size) + 'B'), !a.uploading ? h('span', { className: 'ax', onClick: () => setAttach(x => x.filter((_, j) => j !== i)) }, '✕') : null))) : null,
                !attach.length ? h('div', { className: 'wb-drop-hint' }, t('composer.dropHint')) : null,
                h('textarea', { className: 'wb-draft', ref: draftRef, rows: 1, value: draft, placeholder: t('composer.placeholder'),
                  onChange: e => { setDraft(e.target.value); e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 180) + 'px'; },
                  onKeyDown: e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } } }),
                h('div', { className: 'wb-tool-row' },
                  h('button', { className: 'wb-icon-btn', onClick: () => fileRef.current?.click(), title: t('composer.attach') }, h(PlusIcon)),
                  h('input', { type: 'file', multiple: true, ref: fileRef, style: { display: 'none' }, onChange: e => { uploadFiles([...e.target.files]); e.target.value = ''; } }),
                  h('select', { className: 'wb-chip-select', value: cfg.permission || '', disabled: !curDesc.capabilities?.fileWrite && curDesc.transport !== 'gui', onChange: e => saveCfg({ permission: e.target.value }, true) }, (curDesc.permissions || []).map(p => h('option', { key: p.id, value: p.id }, p.label))),
                  h('div', { className: 'grow' }),
                  h('select', { className: 'wb-chip-select wb-model-select', defaultValue: cfg.model || '', disabled: !curDesc.capabilities?.modelSelect, key: work + (cfg.models?.length || 0) },
                    !curDesc.capabilities?.modelSelect ? h('option', null, t('composer.noModel')) : modelOptions.length ? modelOptions.map(m => h('option', { key: m.v, value: m.v }, m.l)) : h('option', { value: '' }, t('composer.unsyncedModel'))),
                  h('button', { className: 'wb-send', onClick: send, title: t('composer.send') }, h(SendIcon))),
                h('div', { className: 'wb-tool-row', style: { paddingTop: 0 } }, h('span', { className: 'wb-adv', onClick: () => setShowFault(s => !s), role: 'button', tabIndex: 0 }, t('composer.advanced'))),
                h('div', { className: 'wb-fault-row' + (showFault ? ' show' : '') }, h('span', { className: 'lbl' }, t('fault.label')),
                  [['', 'none'], ['bad-model', 'badModel'], ['bad-key', 'badKey'], ['missing-env', 'missingEnv'], ['no-fallback', 'noFallback']].map(([v, l]) => h('button', { key: v, className: 'wb-fault' + (fault === v ? ' on' : ''), onClick: () => setFault(v) }, t('fault.' + l)))))))),
          /* detail right */
          h('aside', { className: 'wb-detail' },
            h('details', { open: true }, h('summary', null, h('span', { className: 'sc' }, '▶'), t('detail.caps')),
              h('div', { className: 'wb-sec-body' }, h('div', { className: 'wb-facts' },
                h('div', null, t('facts.transport'), ' · ', h('b', null, t('facts.perm.' + (cfg.permission || 'read-only')))),
                h('div', null, t('facts.attachments'), h('b', null, canB(t, curDesc.capabilities?.attachments))),
                h('div', null, t('facts.fileWrite'), h('b', null, canB(t, curDesc.capabilities?.fileWrite))),
                h('div', null, t('facts.usage'), h('b', null, canB(t, curDesc.capabilities?.usage))),
                curDesc.capabilities?.unverified
                  ? h('div', { className: 'warn' }, t('facts.unverified'))
                  : curDesc.capabilities?.attachments ? null : h('div', { className: 'warn' }, t('facts.noAttach'))),
                curDesc.transport === 'gui' ? h('button', { className: 'wb-btn wb-btn-outline wb-btn-block', onClick: () => setGuiManage(true) }, t('gui.manage')) : null)),
            h('details', { open: true }, h('summary', null, h('span', { className: 'sc' }, '▶'), t('detail.files'), h('span', { className: 'hint' }, t('detail.filesHint'))),
              h('div', { className: 'wb-sec-body' }, h('div', { className: 'wb-changed' }, changed.length ? changed.map(x => h('button', { key: x.name, className: 'wb-changed-card', onClick: () => setEditFile(x.name) }, h('span', { className: 'ci' }, h(FileIcon)), h('span', { className: 'cb' }, h('span', { className: 'cn' }, esc(x.name)), h('span', { className: 'cm' }, h('span', { className: 'wb-ctag ' + (x.added ? 'add' : 'mod') }, x.added ? t('file.added') : t('file.modified')), h('span', null, fmt(x.size) + 'B'))))) : h('div', { className: 'wb-changed-empty' }, t('detail.filesEmpty'), h('br'), t('detail.filesEmptyHint'))))),
            h('details', null, h('summary', null, h('span', { className: 'sc' }, '▶'), t('detail.api')),
              h('div', { className: 'wb-sec-body' },
                h('div', { className: 'wb-field' }, h('label', null, 'Base URL'), h('div', { className: 'wb-field-input' }, h('input', { defaultValue: cfg.baseUrl || '', placeholder: 'https://…', onBlur: e => saveCfg({ baseUrl: e.target.value }, true) }))),
                h('div', { className: 'wb-field' }, h('label', null, t('apiKey.label')), h('div', { className: 'wb-field-input' }, h('input', { type: 'password', defaultValue: cfg.apiKey || '', placeholder: t('apiKey.savedMask'), onBlur: e => { if (e.target.value) saveCfg({ apiKey: e.target.value }, true); } }))),
                h('button', { className: 'wb-btn wb-btn-primary wb-btn-block', onClick: () => showToast(t('config.autosaved')) }, t('config.save')))),
            h('details', null, h('summary', null, h('span', { className: 'sc' }, '▶'), t('detail.models')),
              h('div', { className: 'wb-sec-body' }, h('button', { className: 'wb-btn wb-btn-outline wb-btn-block', onClick: syncModels }, t('models.sync')), h('div', { className: 'wb-sync-note' }, cfg.syncedAt ? t('models.syncedAt', { count: cfg.models?.length || 0, time: fmtTime(cfg.syncedAt) }) : (curDesc.models?.source === 'none' ? t('models.none') : t('models.unsynced'))))),
            h('details', { open: true }, h('summary', null, h('span', { className: 'sc' }, '▶'), t('detail.usage')),
              h('div', { className: 'wb-sec-body' }, h('div', { className: 'wb-usage' }, usage && usage[work] ? (() => { const a = usage[work]; return h(React.Fragment, null,
                h('div', { className: 'wb-u-row' }, h('span', null, t('usage.tasks')), h('b', null, a.tasks + '/' + a.success + '/' + a.error + '/' + a.aborted)),
                h('div', { className: 'wb-u-row' }, h('span', null, t('usage.input')), h('b', null, fmt(a.inputTokens))),
                h('div', { className: 'wb-u-row' }, h('span', null, t('usage.output')), h('b', null, fmt(a.outputTokens))),
                a.costUsd ? h('div', { className: 'wb-u-row' }, h('span', null, t('usage.cost')), h('b', null, '$' + a.costUsd.toFixed(4))) : null,
                h('div', { className: 'wb-u-models' }, Object.entries(a.models).map(([m, n]) => m + ' ×' + n).join(' · '))); })() : h('div', { style: { color: 'var(--wb-ink3)', fontSize: 11.5 } }, t('usage.empty'))))))),
        /* modals */
        dirOpen ? h(DirPicker, { t, start: cfg.workspace, onClose: () => setDirOpen(false), onPick: async p => { await saveCfg({ workspace: p }, true); setDirOpen(false); showToast(t('ws.set', { path: p })); loadChanged(work); } }) : null,
        editFile ? h(FileEditor, { t, work, name: editFile, onClose: () => setEditFile(null), onSaved: () => loadChanged(work) }) : null);
    }

    /* Tray with two text lines: the Work Autoswap ticket-board mark, drawn in
       the shell icons' 16 viewBox / 1.3 stroke geometry at any requested size. */
    function TrayGlyph({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('rect', { x: 2.75, y: 2.25, width: 10.5, height: 8, rx: 1.5 }),
        h('path', { d: 'M4.75 5.25h6.5M4.75 7.75h4' }),
        h('path', { d: 'M2.75 8.5v3a1.5 1.5 0 001.5 1.5h7.5a1.5 1.5 0 001.5-1.5v-3' }));
    }

    /* Chat bubble with two text lines: the WeChat iLink channel mark, same
       16 viewBox / 1.3 stroke geometry as the shell's own icons. */
    function ChatGlyph({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M8 2.25c3.31 0 6 2.19 6 4.89 0 2.7-2.69 4.89-6 4.89-.62 0-1.22-.08-1.78-.22L3.5 13.2l.53-2.24C2.79 10.06 2 8.68 2 7.14c0-2.7 2.69-4.89 6-4.89Z' }),
        h('path', { d: 'M5.4 6.4h5.2M5.4 8.6h3.2' }));
    }

    /* ── sidebar nav icon (Work Autoswap) ── */
    function WorkBridgeIcon({ size = 20 }) {
      return h(TrayGlyph, { size });
    }

    /* Filled by apply(); null until the plugin mounts. */
    let LayoutContext = null;
    /* Returning to the Conversation closes the ticket board; the layout
       service selects a main panel by key, so a null selection shows chat. */
    function PanelClose({ t }) {
      const layout = LayoutContext ? React.useContext(LayoutContext) : null;
      return h('button', { className: 'wb-panel-close', type: 'button', title: t('panel.collapse'), 'aria-label': t('panel.collapse'), onClick: () => layout?.selectPanel?.(null) }, '×');
    }

    /* ── settings section rail glyph (WeChat iLink) ── */
    function WorkBridgeSettingsIcon({ size = 16 }) {
      return h(ChatGlyph, { size });
    }
    function WorkBridgeSettingsSection(props) {
      return h(ILinkSettingsSection, { t: props.t });
    }

    const NS = 'work-bridge';
    const zh = {
      "panel.title": "Work Autoswap",
      "panel.sub": "把任务派给任意 work · 一套引擎兼容 CLI / HTTP / GUI",
      "panel.collapse": "收起工单台",
      "nav": "Work Autoswap",
      "conn.live": "实时",
      "conn.retrying": "重连中",
      "roster.title": "Work 名册",
      "roster.available": "{count} 可用",
      "roster.collapse": "收起名册",
      "roster.expand": "展开名册",
      "roster.mobileLabel": "选择 Work",
      "install.toolbar": "CLI 安装",
      "install.eyebrow": "开始使用",
      "install.title": "安装 {name}",
      "install.subtitle": "完成安装和版本验证后，即可在这里开始对话。",
      "install.agentTitle": "交给 Agent Work",
      "install.agentDesc": "由可用的 Agent Work 在后台真实执行安装和版本验证，你可以继续处理其他工作。",
      "install.start": "让 Agent Work 安装",
      "install.runningTitle": "Agent Work 正在后台安装",
      "install.runningDesc": "{name} 正在执行安装，可以切换到其他工具，进度会保留。",
      "install.runningAction": "后台安装中",
      "install.doneTitle": "安装完成",
      "install.doneDesc": "CLI 已通过真实版本检测，正在进入对话。",
      "install.errorTitle": "安装失败",
      "install.retry": "重试安装",
      "install.cancel": "取消安装",
      "install.cancelSent": "已请求取消安装",
      "install.requestFailed": "无法启动安装",
      "install.progressEnv": "选择 Agent Work 并检测安装环境",
      "install.progressInstall": "安装 CLI 与依赖",
      "install.progressVerify": "验证版本并连接 Work",
      "install.securityNote": "点击安装即授权本次任务使用完全访问权限；不会更改任何 work 的默认权限。",
      "install.manualTitle": "也可以手动安装",
      "install.manualDesc": "如果你希望自己控制安装过程，按下面三步操作。",
      "install.prepare": "准备运行环境",
      "install.prepareHint": "安装 Node.js LTS，并确认 npm 可以在终端中使用。",
      "install.runCommand": "运行安装命令",
      "install.verify": "验证安装",
      "install.verifyHint": "在终端检查版本，然后回到此页面。",
      "install.copy": "复制命令",
      "install.copied": "命令已复制",
      "install.copyFailed": "复制失败，请手动选择命令",
      "install.docs": "查看官方安装文档",
      "auth.toolbar": "连接账号",
      "auth.eyebrow": "CLI authentication",
      "auth.title": "连接 {name}",
      "auth.subtitle": "使用官方账号授权或 API Key。认证检测通过后，自动进入对话。",
      "auth.httpSubtitle": "先配置凭据并通过真实接口检测，再进入会话。",
      "auth.baseUrl": "OpenAI 兼容接口地址",
      "auth.baseUrlPlaceholder": "https://api.openai.com/v1",
      "auth.pill": "需要登录",
      "auth.officialTitle": "使用官方账号登录",
      "auth.officialDesc": "打开系统终端并运行官方登录命令。授权过程由对应 CLI 托管，Work Autoswap 不会读取你的密码。",
      "auth.waitingTitle": "等待你完成授权",
      "auth.waitingDesc": "登录终端已打开。完成浏览器或终端授权后，这里会自动检测连接状态。",
      "auth.errorTitle": "登录流程未完成",
      "auth.start": "打开登录终端",
      "auth.retry": "重新打开终端",
      "auth.waitingAction": "等待授权",
      "auth.cancel": "停止等待",
      "auth.refresh": "重新检测",
      "auth.manual": "手动命令",
      "auth.followUp": "终端打开后，再输入 {command} 完成账号授权。",
      "auth.docs": "查看官方认证文档",
      "auth.keyTitle": "或使用 API Key 连接",
      "auth.httpKeyTitle": "使用 API Key 连接",
      "auth.keyDesc": "Key 仅保存到本机 Host 的私有配置文件，并以 0600 权限保护。",
      "auth.keyLabel": "{env}",
      "auth.keyPlaceholder": "粘贴 API Key",
      "auth.connect": "保存并连接",
      "auth.connecting": "正在连接",
      "auth.keyNote": "保存后立即检测；页面不会回显完整 Key。",
      "auth.keyLink": "获取 API Key",
      "auth.requestFailed": "无法启动登录流程",
      "auth.saved": "凭据已保存，正在检测连接",
      "auth.notConnected": "凭据尚未通过检测，请检查后重试",
      "gui.toolbar": "GUI 接入",
      "gui.manage": "GUI 接入管理",
      "gui.back": "返回工单",
      "gui.eyebrow": "OFFICIAL DESKTOP APP",
      "gui.title": "接入 {name}",
      "gui.subtitle": "通过官方桌面应用完成账号交接，不会在网页中收集你的账号密码。",
      "gui.pill": "手动确认",
      "gui.absentTitle": "未检测到官方应用",
      "gui.absentDesc": "请先安装官方应用，然后重新检测。",
      "gui.availableTitle": "已检测到官方应用",
      "gui.availableDesc": "打开应用并完成登录，再回来明确确认。启动应用不会改变登录状态。",
      "gui.confirmedTitle": "已记录你的登录确认",
      "gui.confirmedDesc": "官方应用可用，登录状态由你确认；这不是系统自动验证结果。",
      "gui.open": "打开官方应用",
      "gui.opening": "正在打开…",
      "gui.reopen": "重新打开应用",
      "gui.confirm": "我已完成登录",
      "gui.confirming": "正在记录…",
      "gui.revoke": "撤销确认",
      "gui.stepOpen": "打开官方应用",
      "gui.stepLogin": "在官方应用中完成登录",
      "gui.stepConfirm": "返回此处并明确确认",
      "gui.executionNote": "确认只记录登录交接，不代表系统已自动验证账号；GUI 任务执行尚未接入。",
      "gui.opened": "已打开官方应用，请在其中完成登录",
      "gui.confirmed": "已记录登录确认",
      "gui.revoked": "已撤销登录确认",
      "gui.requestFailed": "GUI 接入操作失败",
      "status.guiConfirmed": "已确认",
      "status.ready": "可直连",
      "status.notLoggedIn": "未登录",
      "status.guiOnly": "仅GUI",
      "status.absent": "未安装",
      "status.notConfigured": "未配置",
      "ws.choose": "选择工作区",
      "ws.set": "工作区已设为 {path}",
      "session.new": "新会话",
      "session.untitled": "会话",
      "session.tasks": "{count} 任务",
      "session.back": "返回",
      "empty.give": "给",
      "empty.currentWork": "当前 work",
      "empty.task": "下达任务",
      "empty.rule": "一张工单 = 一次派发 · 自动选路 · 失败兜底",
      "composer.dropHint": "拖拽文件上传，或点 ＋ 选择",
      "composer.placeholder": "给当前 work 下达任务…",
      "composer.attach": "上传附件",
      "composer.noModel": "无模型选择",
      "composer.unsyncedModel": "未同步模型",
      "composer.send": "派发 (Cmd+Enter)",
      "composer.advanced": "⚙ 高级 · 故障注入",
      "fault.label": "故障注入",
      "fault.none": "无",
      "fault.badModel": "错误模型",
      "fault.badKey": "无效密钥",
      "fault.missingEnv": "缺失凭据",
      "fault.noFallback": "禁止回退",
      "state.running": "运行中",
      "state.settled": "已结算",
      "tag.direct": "直连",
      "tag.fallback": "已回退",
      "ticket.result": "结果",
      "ticket.failure": "失败诊断",
      "ticket.seeLogs": "见日志",
      "ticket.route": "执行路径",
      "upload.uploading": "上传中",
      "upload.tooLarge": "{name} 超过 10MB",
      "upload.done": "已上传 {name}",
      "upload.failed": "上传失败 {error}",
      "dispatch.empty": "任务文本与附件均为空",
      "dispatch.uploading": "附件仍在上传",
      "dispatch.notLoggedIn": "{name} 未登录",
      "work.loadingEyebrow": "WORK 连接",
      "work.loadingTitle": "正在连接 {name}",
      "work.loadingSubtitle": "正在读取配置与账号状态，请稍候。",
      "work.errorTitle": "连接失败",
      "work.loadFailed": "无法加载当前 Work，请检查连接后重试。",
      "dispatch.absent": "{name} 未安装",
      "cancel.sent": "已发送取消",
      "config.saved": "配置已保存",
      "config.autosaved": "配置已自动保存（失焦即存）",
      "config.save": "保存配置",
      "apiKey.label": "API Key（掩码，留空不改）",
      "apiKey.savedMask": "•••• 已保存",
      "models.sync": "同步模型列表",
      "models.syncing": "同步中…",
      "models.syncFailed": "同步失败 {error}",
      "models.synced": "已同步 {count} 个模型",
      "models.syncedAt": "已同步 {count} 个 · {time}",
      "models.none": "无模型",
      "models.unsynced": "未同步",
      "detail.caps": "能力",
      "facts.transport": "接入方式",
      "facts.attachments": "附件：",
      "facts.fileWrite": "写文件：",
      "facts.usage": "用量统计：",
      "facts.unverified": "结果未验证：只能看日志/截图判断成败",
      "facts.noAttach": "不支持附件：请先把文件放进工作区",
      "facts.yes": "支持",
      "facts.no": "不支持",
      "facts.perm.read-only": "只读",
      "facts.perm.workspace-write": "工作区可写",
      "facts.perm.full-access": "完全访问",
      "facts.perm.gui": "GUI 控制",
      "detail.files": "修改的文件",
      "detail.filesHint": "点击编辑",
      "detail.filesEmpty": "暂无修改",
      "detail.filesEmptyHint": "派发写文件任务后出现",
      "detail.api": "API 配置",
      "detail.models": "模型同步",
      "detail.usage": "消耗",
      "file.added": "新增",
      "file.modified": "修改",
      "file.save": "保存修改",
      "file.saved": "已保存 {name}",
      "usage.tasks": "任务/成功/失败/取消",
      "usage.input": "输入",
      "usage.output": "输出",
      "usage.cost": "成本",
      "usage.empty": "暂无任务",
      "usage.model": "模型",
      "usage.in": "入",
      "usage.out": "出",
      "usage.cached": "缓存",
      "dir.title": "选择工作区文件夹",
      "dir.count": "{count} 个子文件夹",
      "dir.empty": "无子目录",
      "dir.parent": "上级目录",
      "dir.open": "打开",
      "loading": "加载中…",
      "common.cancel": "取消",
      "common.close": "关闭",
      "ilink.nav": "WeChat iLink",
      "ilink.sectionTitle": "WeChat iLink",
      "ilink.sectionDesc": "扫码绑定微信个人号，收到的消息由回答模型即时回复",
      "ilink.connected": "已连接微信 iLink",
      "ilink.disconnected": "未连接",
      "ilink.answered": "已回答 {count} 条",
      "ilink.lastReply": "最近回复 {time}",
      "ilink.noMessages": "尚未收到消息",
      "ilink.hint": "扫码绑定后，微信收到的消息由回答模型即时回复",
      "ilink.history": "对话详情",
      "ilink.historyCount": "{count} 条",
      "ilink.historyEmpty": "暂无对话记录，收到消息后这里会显示问答内容",
      "ilink.exAnswered": "已回复",
      "ilink.exFailed": "发送失败",
      "ilink.exDropped": "未回复",
      "ilink.exNonText": "（非文字消息）",
      "ilink.unbind": "解绑",
      "ilink.unbound": "已解绑微信",
      "ilink.connect": "扫码连接微信",
      "ilink.qrLoading": "获取二维码…",
      "ilink.qrFailed": "二维码生成失败",
      "ilink.qrExpired": "二维码已过期",
      "ilink.qrRegenerate": "重新生成",
      "ilink.qrBound": "已绑定微信",
      "ilink.qrDone": "完成",
      "ilink.qrScanned": "已扫码，请在手机上确认",
      "ilink.qrScan": "用微信扫码绑定",
      "ilink.qrAlt": "微信登录二维码",
      "ilink.qrHint": "手机微信 → 扫一扫；有效期约 1 分钟，过期自动刷新",
      "ilink.qrOpen": "或在手机上打开绑定页",
      "ilink.qrLater": "稍后",
      "ilink.model": "回答模型",
      "ilink.baseUrl": "模型地址",
      "ilink.apiKey": "API Key（留空暂存现值）",
      "ilink.keySet": "已配置密钥",
      "ilink.keyUnset": "未配置密钥（将用网关默认凭据）",
      "ilink.keyDefault": "默认使用网关凭据",
      "ilink.reading": "读取中…",
      "ilink.modelSaved": "回答模型已保存",
      "ilink.saveModel": "保存回答模型",
      "ilink.system": "人设 / 背景资料",
      "ilink.systemPlaceholder": "告诉模型你的身份、业务背景或回答风格，每条消息都会带上",
      "ilink.commandHint": "也可以在微信里发 /帮助 查看配置指令",
    };
    const en = {
      "panel.title": "Work Autoswap",
      "panel.sub": "Dispatch tasks to any work · one engine for CLI / HTTP / GUI",
      "panel.collapse": "Close the ticket board",
      "nav": "Work Autoswap",
      "conn.live": "Live",
      "conn.retrying": "Reconnecting",
      "roster.title": "Work roster",
      "roster.available": "{count} available",
      "roster.collapse": "Collapse roster",
      "roster.expand": "Expand roster",
      "roster.mobileLabel": "Choose work",
      "install.toolbar": "CLI setup",
      "install.eyebrow": "Get started",
      "install.title": "Install {name}",
      "install.subtitle": "Install the CLI and verify its version before starting a conversation.",
      "install.agentTitle": "Let Agent Work handle it",
      "install.agentDesc": "An available Agent Work performs the real installation and version check in the background while you keep working.",
      "install.start": "Install with Agent Work",
      "install.runningTitle": "Agent Work is installing in the background",
      "install.runningDesc": "{name} is running the installation. You can switch tools without losing progress.",
      "install.runningAction": "Installing",
      "install.doneTitle": "Installation complete",
      "install.doneDesc": "The CLI passed a real version check. Opening the conversation now.",
      "install.errorTitle": "Installation failed",
      "install.retry": "Retry installation",
      "install.cancel": "Cancel installation",
      "install.cancelSent": "Installation cancellation requested",
      "install.requestFailed": "Could not start the installation",
      "install.progressEnv": "Select an Agent Work and check the environment",
      "install.progressInstall": "Install the CLI and dependencies",
      "install.progressVerify": "Verify the version and connect the work",
      "install.securityNote": "Starting installation grants full access to this task only; no work's default permission changes.",
      "install.manualTitle": "Or install manually",
      "install.manualDesc": "Follow these three steps to control the installation yourself.",
      "install.prepare": "Prepare the runtime",
      "install.prepareHint": "Install Node.js LTS and make sure npm is available in your terminal.",
      "install.runCommand": "Run the installation command",
      "install.verify": "Verify the installation",
      "install.verifyHint": "Check the version in your terminal, then return to this page.",
      "install.copy": "Copy command",
      "install.copied": "Command copied",
      "install.copyFailed": "Copy failed; select the command manually",
      "install.docs": "View official installation guide",
      "auth.toolbar": "Connect account",
      "auth.eyebrow": "CLI authentication",
      "auth.title": "Connect {name}",
      "auth.subtitle": "Use official account authorization or an API Key. The conversation opens after authentication is detected.",
      "auth.httpSubtitle": "Configure a credential and pass a real API check before entering the conversation.",
      "auth.baseUrl": "OpenAI-compatible endpoint",
      "auth.baseUrlPlaceholder": "https://api.openai.com/v1",
      "auth.pill": "Sign-in required",
      "auth.officialTitle": "Sign in with the official account",
      "auth.officialDesc": "Open a system terminal with the official login command. The CLI owns authorization; Work Autoswap never reads your password.",
      "auth.waitingTitle": "Waiting for authorization",
      "auth.waitingDesc": "The login terminal is open. This page detects the connection after you finish browser or terminal authorization.",
      "auth.errorTitle": "Login did not complete",
      "auth.start": "Open login terminal",
      "auth.retry": "Reopen terminal",
      "auth.waitingAction": "Waiting",
      "auth.cancel": "Stop waiting",
      "auth.refresh": "Check again",
      "auth.manual": "Manual command",
      "auth.followUp": "After the terminal opens, enter {command} to authorize your account.",
      "auth.docs": "View official authentication guide",
      "auth.keyTitle": "Or connect with an API Key",
      "auth.httpKeyTitle": "Connect with an API Key",
      "auth.keyDesc": "The key is stored only in the local Host's private configuration file with 0600 permissions.",
      "auth.keyLabel": "{env}",
      "auth.keyPlaceholder": "Paste an API Key",
      "auth.connect": "Save and connect",
      "auth.connecting": "Connecting",
      "auth.keyNote": "The connection is checked immediately; the full key is never displayed.",
      "auth.keyLink": "Get an API Key",
      "auth.requestFailed": "Could not start the login flow",
      "auth.saved": "Credential saved; checking the connection",
      "auth.notConnected": "The credential did not pass the connection check. Review it and try again.",
      "gui.toolbar": "GUI connection",
      "gui.manage": "Manage GUI connection",
      "gui.back": "Back to tickets",
      "gui.eyebrow": "OFFICIAL DESKTOP APP",
      "gui.title": "Connect {name}",
      "gui.subtitle": "Complete the account handoff in the official desktop app. This page never collects your account password.",
      "gui.pill": "Manual handoff",
      "gui.absentTitle": "Official app not detected",
      "gui.absentDesc": "Install the official app, then run detection again.",
      "gui.availableTitle": "Official app detected",
      "gui.availableDesc": "Open the app, sign in, then return and explicitly confirm. Opening the app does not change its account state.",
      "gui.confirmedTitle": "Your login confirmation is recorded",
      "gui.confirmedDesc": "The official app is available and you confirmed the account state. This is not an automatic verification result.",
      "gui.open": "Open official app",
      "gui.opening": "Opening…",
      "gui.reopen": "Reopen official app",
      "gui.confirm": "I have signed in",
      "gui.confirming": "Recording…",
      "gui.revoke": "Revoke confirmation",
      "gui.stepOpen": "Open the official app",
      "gui.stepLogin": "Sign in inside the official app",
      "gui.stepConfirm": "Return here and explicitly confirm",
      "gui.executionNote": "Confirmation records your handoff; it is not automatic account verification. GUI task execution is not connected yet.",
      "gui.opened": "Official app opened. Complete sign-in there.",
      "gui.confirmed": "Login confirmation recorded",
      "gui.revoked": "Login confirmation revoked",
      "gui.requestFailed": "The GUI connection action failed",
      "status.guiConfirmed": "Confirmed",
      "status.ready": "Direct",
      "status.notLoggedIn": "Signed out",
      "status.guiOnly": "GUI only",
      "status.absent": "Not installed",
      "status.notConfigured": "Not configured",
      "ws.choose": "Choose workspace",
      "ws.set": "Workspace set to {path}",
      "session.new": "New session",
      "session.untitled": "Session",
      "session.tasks": "{count} tasks",
      "session.back": "Back",
      "empty.give": "Give",
      "empty.currentWork": "the current work",
      "empty.task": "a task",
      "empty.rule": "One ticket = one dispatch · automatic routing · fallback on failure",
      "composer.dropHint": "Drop files to upload, or click ＋ to choose",
      "composer.placeholder": "Give the current work a task…",
      "composer.attach": "Upload attachments",
      "composer.noModel": "No model selection",
      "composer.unsyncedModel": "No models synced",
      "composer.send": "Dispatch (Cmd+Enter)",
      "composer.advanced": "⚙ Advanced · fault injection",
      "fault.label": "Fault injection",
      "fault.none": "None",
      "fault.badModel": "Bad model",
      "fault.badKey": "Invalid key",
      "fault.missingEnv": "Missing credential",
      "fault.noFallback": "No fallback",
      "state.running": "Running",
      "state.settled": "Settled",
      "tag.direct": "Direct",
      "tag.fallback": "Fell back",
      "ticket.result": "Result",
      "ticket.failure": "Failure diagnosis",
      "ticket.seeLogs": "See logs",
      "ticket.route": "Route",
      "upload.uploading": "Uploading",
      "upload.tooLarge": "{name} exceeds 10MB",
      "upload.done": "Uploaded {name}",
      "upload.failed": "Upload failed {error}",
      "dispatch.empty": "The task text and attachments are both empty",
      "dispatch.uploading": "Attachments are still uploading",
      "dispatch.notLoggedIn": "{name} is not signed in",
      "work.loadingEyebrow": "Work connection",
      "work.loadingTitle": "Connecting {name}",
      "work.loadingSubtitle": "Loading configuration and account status.",
      "work.errorTitle": "Connection failed",
      "work.loadFailed": "Could not load this Work. Check the connection and try again.",
      "dispatch.absent": "{name} is not installed",
      "cancel.sent": "Cancellation sent",
      "config.saved": "Configuration saved",
      "config.autosaved": "Configuration saves automatically on blur",
      "config.save": "Save configuration",
      "apiKey.label": "API key (masked; leave empty to keep)",
      "apiKey.savedMask": "•••• saved",
      "models.sync": "Sync model list",
      "models.syncing": "Syncing…",
      "models.syncFailed": "Sync failed {error}",
      "models.synced": "Synced {count} models",
      "models.syncedAt": "{count} synced · {time}",
      "models.none": "No models",
      "models.unsynced": "Not synced",
      "detail.caps": "Capabilities",
      "facts.transport": "Access",
      "facts.attachments": "Attachments: ",
      "facts.fileWrite": "File write: ",
      "facts.usage": "Usage metering: ",
      "facts.unverified": "Unverified result: judge success from logs or screenshots",
      "facts.noAttach": "No attachments: put the file in the workspace first",
      "facts.yes": "yes",
      "facts.no": "no",
      "facts.perm.read-only": "read only",
      "facts.perm.workspace-write": "workspace writable",
      "facts.perm.full-access": "full access",
      "facts.perm.gui": "GUI control",
      "detail.files": "Changed files",
      "detail.filesHint": "Click to edit",
      "detail.filesEmpty": "No changes yet",
      "detail.filesEmptyHint": "Appears after a file-writing dispatch",
      "detail.api": "API configuration",
      "detail.models": "Model sync",
      "detail.usage": "Usage",
      "file.added": "Added",
      "file.modified": "Modified",
      "file.save": "Save changes",
      "file.saved": "Saved {name}",
      "usage.tasks": "Tasks / ok / failed / cancelled",
      "usage.input": "Input",
      "usage.output": "Output",
      "usage.cost": "Cost",
      "usage.empty": "No tasks yet",
      "usage.model": "Model",
      "usage.in": "In",
      "usage.out": "Out",
      "usage.cached": "Cached",
      "dir.title": "Choose a workspace folder",
      "dir.count": "{count} subfolders",
      "dir.empty": "No subfolders",
      "dir.parent": "Parent folder",
      "dir.open": "Open",
      "loading": "Loading…",
      "common.cancel": "Cancel",
      "common.close": "Close",
      "ilink.nav": "WeChat iLink",
      "ilink.sectionTitle": "WeChat iLink",
      "ilink.sectionDesc": "Bind your personal WeChat by QR code; the answer model replies to incoming messages instantly",
      "ilink.connected": "WeChat iLink connected",
      "ilink.disconnected": "Not connected",
      "ilink.answered": "{count} answered",
      "ilink.lastReply": "Last reply {time}",
      "ilink.noMessages": "No messages yet",
      "ilink.hint": "Once bound by QR code, the answer model replies to incoming WeChat messages instantly",
      "ilink.history": "Conversation detail",
      "ilink.historyCount": "{count}",
      "ilink.historyEmpty": "No exchanges yet; questions and answers appear here once messages arrive",
      "ilink.exAnswered": "Answered",
      "ilink.exFailed": "Send failed",
      "ilink.exDropped": "Not answered",
      "ilink.exNonText": "(non-text message)",
      "ilink.unbind": "Unbind",
      "ilink.unbound": "WeChat unbound",
      "ilink.connect": "Connect WeChat",
      "ilink.qrLoading": "Getting QR code…",
      "ilink.qrFailed": "Failed to create the QR code",
      "ilink.qrExpired": "QR code expired",
      "ilink.qrRegenerate": "Regenerate",
      "ilink.qrBound": "WeChat bound",
      "ilink.qrDone": "Done",
      "ilink.qrScanned": "Scanned; confirm on your phone",
      "ilink.qrScan": "Scan with WeChat to bind",
      "ilink.qrAlt": "WeChat sign-in QR code",
      "ilink.qrHint": "WeChat on phone → Scan; valid for about a minute, refreshes after it expires",
      "ilink.qrOpen": "Or open the binding page on your phone",
      "ilink.qrLater": "Later",
      "ilink.model": "Answer model",
      "ilink.baseUrl": "Model endpoint",
      "ilink.apiKey": "API key (leave empty to keep the current one)",
      "ilink.keySet": "key configured",
      "ilink.keyUnset": "no key (gateway default credential)",
      "ilink.keyDefault": "Gateway credential by default",
      "ilink.reading": "Reading…",
      "ilink.modelSaved": "Answer model saved",
      "ilink.saveModel": "Save answer model",
      "ilink.system": "Persona / background",
      "ilink.systemPlaceholder": "Tell the model your identity, business context, or reply style; every message carries it",
      "ilink.commandHint": "You can also send /help in WeChat for configuration commands",
    };
    const PANEL_ID = 'work-bridge';

    const inject = ['slots', 'layout', 'locale'];
    function apply(ctx) {
      const t = ctx.locale.bind(NS);
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'work-bridge: dictionaries');
      // The sidebar seats components without the plugin context, so the main
      // panel reaches layout through this provider rather than ctx props.
      LayoutContext = React.createContext(null);
      const MainPanel = (props) => h(LayoutContext.Provider, { value: ctx.layout }, h(WorkBridgePanel, { ...props, t }));
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main', key: PANEL_ID, locale: NS, inject: () => ({}),
      }, MainPanel));
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id: PANEL_ID, order: 46, locale: NS, label: () => t('nav'),
      }, WorkBridgeIcon));
      // Settings page section: the WeChat iLink channel only.
      ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section', id: 'work-bridge', order: 6, label: () => t('ilink.nav'), locale: NS, inject: () => ({ t }),
      }, WorkBridgeSettingsSection), { locale: NS }), 'work-bridge: settings section');
      // One icon registration under this section's own id; every other row
      // keeps the shell's per-section glyph.
      ctx.effect(() => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon', id: 'work-bridge', label: () => t('ilink.nav'),
      }, WorkBridgeSettingsIcon)), 'work-bridge: settings icon');
    }
    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});