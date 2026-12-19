import assert from "node:assert/strict";

export async function verifySidebarDirectories(owner, peer, until, choose, send, fillEditor) {
  const sidebar = "#workspace-sidebar";
  const page = ".workspace-page";
  const exact = (browser, root, selector, label) => browser.run(
    "(() => { const node=Array.from(document.querySelectorAll("+JSON.stringify(root+" "+selector)+")).find(node=>node.textContent.trim()==="+JSON.stringify(label)+"); if (!node||node.disabled)return false; node.click();return true;})()");
  const sidebarButton = (browser, name) => exact(browser, sidebar, "button", name);
  const pageButton = (browser, name) => exact(browser, page, "button", name);
  const decorated = (browser, label, tone) => browser.run(
    "Array.from(document.querySelectorAll('.workspace-page .workspace-action')).some(button=>button.textContent.trim()==="+JSON.stringify(label)+
    "&&button.dataset.tone==="+JSON.stringify(tone)+"&&Boolean(button.querySelector('svg[aria-hidden=true]')))");
  const viewport = (browser, width, height = 780) => browser.call("Emulation.setDeviceMetricsOverride",
    { width, height, mobile: width <= 768, deviceScaleFactor: 1 });
  const verifyFit = async (browser, widths) => {
    for (const width of widths) {
      await viewport(browser, width);
      await until(() => browser.run("innerWidth === "+width), width+" px viewport applied");
      assert.equal(await browser.run("(()=>{const view=document.querySelector('.workspace-page');const scroll=view.querySelector('.workspace-page-scroll');const cards=[...view.querySelectorAll('.workspace-item-list > li')];return view.getBoundingClientRect().right<=innerWidth+1 && scroll.scrollWidth<=scroll.clientWidth+1 && cards.every(card=>card.scrollWidth<=card.clientWidth+1);})()"), true, "workspace page fits at "+width+" px");
    }
    await browser.call("Emulation.clearDeviceMetricsOverride");
  };
  const sidebarLayout = browser => browser.run(`(() => {
    const nav = document.querySelector('.live-sidebar-scroll');
    const bounds = node => node.getBoundingClientRect();
    const groups = [...nav.querySelectorAll('.side-group')].map(group => {
      const summary = group.querySelector('summary');
      const title = summary.querySelector('span');
      return {
        name: title.textContent,
        top: bounds(summary).top,
        rows: [...group.querySelectorAll('.side-group-items > .side-row')].map(row => {
          const label = row.querySelector('.side-conversation-name');
          const icon = row.firstElementChild;
          const star = row.querySelector('.sidebar-star-mark');
          return {
            offset: Math.round(bounds(row).left - bounds(summary).left),
            labelOffset: Math.round(bounds(label).left - bounds(title).left),
            iconCenter: Math.round(bounds(icon).left + bounds(icon).width / 2),
            gap: Math.round(bounds(row).top - bounds(summary).bottom),
            starInset: star && Math.round(bounds(row).right - bounds(star).right),
            starAtEnd: !star || row.lastElementChild === star,
          };
        }),
      };
    });
    return { overflow: nav.scrollWidth - nav.clientWidth, groups };
  })()`);
  const verifyHierarchy = async browser => {
    const layout = await sidebarLayout(browser);
    assert.ok(layout.overflow <= 1, "sidebar has no horizontal overflow");
    const rows = layout.groups.flatMap(group => group.rows);
    assert.ok(rows.length >= 4);
    assert.equal(new Set(rows.map(row => row.iconCenter)).size, 1, "channels, avatars and actions share an icon center");
    for (const group of layout.groups) {
      if (group.rows.length) assert.ok(group.rows[0].gap >= 3 && group.rows[0].gap <= 7, group.name+" has a small heading gap");
      for (const row of group.rows) {
        assert.equal(row.offset, 16, group.name+" child row indentation");
        assert.ok(row.labelOffset >= 16 && row.labelOffset <= 20, group.name+" label hierarchy");
        assert.equal(row.starAtEnd, true, "star is the last adornment");
        if (row.starInset !== null) assert.equal(row.starInset, 8, "filled star aligns to the same right inset");
      }
    }
  };
  const heading = (browser, name) => until(() => browser.run("document.querySelector('.workspace-page-heading h1')?.textContent==="+JSON.stringify(name)), name+" view");
  const starred = (browser, label) => browser.run(
    "Array.from(document.querySelectorAll('.workspace-sidebar-divider + .side-group-container .conversation-row')).some(row=>row.textContent.includes("+JSON.stringify(label)+"))");
  const starButton = '.chat-titlebar button[aria-label="Star conversation"]';
  const toggleStar = (browser, label, next) => until(async () => {
    const ready = await browser.run("(()=>{const button=document.querySelector("+JSON.stringify(starButton)+");if(!button||button.disabled)return false;if(button.getAttribute('aria-pressed')!=="+JSON.stringify(String(next))+"){button.click();return false;}return true;})()");
    return ready && (await starred(browser, label)) === next;
  }, label+" starred state");

  assert.deepEqual(await owner.run("Array.from(document.querySelectorAll('.live-sidebar-scroll .workspace-shortcuts button, .live-sidebar-scroll .workspace-sidebar-divider, .live-sidebar-scroll summary')).map(n=>n.matches('hr')?'divider':n.textContent.trim())"),
    ["Saved", "To-dos", "Directories", "divider", "Starred", "Channels", "Direct messages", "Apps"]);
  const starSummary = ".workspace-sidebar-divider + .side-group-container summary";
  await owner.run("document.querySelector("+JSON.stringify(starSummary)+").focus()");
  await owner.call("Input.dispatchKeyEvent", { type:"keyDown", key:" ", code:"Space", windowsVirtualKeyCode:32 });
  await owner.call("Input.dispatchKeyEvent", { type:"keyUp", key:" ", code:"Space", windowsVirtualKeyCode:32 });
  await until(() => owner.run("!document.querySelector("+JSON.stringify(starSummary)+").parentElement.open"), "Starred collapses by keyboard");
  await exact(owner, sidebar, "summary", "Starred");
  await toggleStar(owner, "general", true);
  assert.equal(await owner.run("Array.from(document.querySelectorAll('.live-sidebar-scroll .conversation-row .side-conversation-name')).filter(n=>n.textContent==='general').length===2 && Boolean(document.querySelector('.sidebar-star-mark'))"), true);
  await owner.go("/workspace");
  await choose(owner);
  await until(() => starred(owner, "general"), "channel star survives reload");
  await owner.click("Employee B");
  await until(() => owner.run("document.querySelector('.chat-title h1')?.textContent==='Employee B'"), "open DM for starring");
  await toggleStar(owner, "Employee B", true);
  await verifyHierarchy(owner);
  await owner.run("document.querySelector('.workspace-sidebar-divider + .side-group-container summary').focus()");
  await owner.call("Input.dispatchKeyEvent", { type:"keyDown", key:"Tab", windowsVirtualKeyCode:9 });
  await owner.call("Input.dispatchKeyEvent", { type:"keyUp", key:"Tab", windowsVirtualKeyCode:9 });
  await until(() => owner.run("document.activeElement?.matches('.side-group-items > .side-row:focus-visible') && getComputedStyle(document.activeElement).outlineStyle==='solid'"), "keyboard can focus a nested starred row with a visible outline");
  await owner.go("/workspace");
  await choose(owner);
  await until(() => starred(owner, "Employee B"), "DM star survives reload");
  await owner.run("Array.from(document.querySelectorAll('.workspace-sidebar-divider + .side-group-container .conversation-row')).find(row=>row.textContent.includes('Employee B')).click()");
  await until(() => owner.run("document.querySelector('.chat-title h1')?.textContent==='Employee B'"), "open the starred DM");
  await toggleStar(owner, "Employee B", false);
  await choose(owner);
  await toggleStar(owner, "general", false);

  const phrase = "Sidebar saved test " + Date.now().toString(36);
  const save = async text => {
    await send(owner, text);
    const getRow = "Array.from(document.querySelectorAll('.message')).find(row=>row.textContent.includes("+JSON.stringify(text)+"))";
    await until(() => owner.run("Boolean("+getRow+")"), "fixture message appears");
    await owner.run("("+getRow+").querySelector('button[aria-label=\"More message actions\"]').click()");
    await until(() => exact(owner, ".message-menu:popover-open", "button", "Add to saved"), "save with message action");
  };
  await save(phrase + " " + "資料🌐".repeat(45));
  await sidebarButton(owner, "Saved");
  await heading(owner, "Saved");
  await until(() => owner.shows(phrase), "Saved shows authorized message preview");
  for (const [label, tone] of [["Open message", "secondary"], ["Move to To-dos", "accent"], ["Remove from Saved", "danger"], ["Clear all saved", "danger"]]) {
    assert.equal(await decorated(owner, label, tone), true, "Saved action has icon and tone: " + label);
  }
  await verifyFit(owner, [1680, 1024, 768, 390]);
  await sidebarButton(peer, "Saved");
  await heading(peer, "Saved");
  assert.equal(await peer.shows(phrase), false);
  await pageButton(owner, "Open message");
  await until(() => owner.run("document.querySelector('.message-target')?.textContent.includes("+JSON.stringify(phrase)+")"), "Saved jumps to original");
  await sidebarButton(owner, "Saved");
  await heading(owner, "Saved");
  await fillEditor(owner, '.library-search input', phrase);
  await pageButton(owner, "Move to To-dos");
  await until(() => owner.shows("Moved to To-dos."), "moving saved item confirms completion");
  await sidebarButton(owner, "To-dos");
  await heading(owner, "To-dos");
  await until(() => owner.shows(phrase), "moved message is a to-do");
  await fillEditor(owner, '.library-search input', phrase);
  assert.equal(await decorated(owner, "Complete", "accent"), true);
  await pageButton(owner, "Complete");
  await until(() => owner.shows("To-do completed."), "to-do completion persists");
  await until(() => decorated(owner, "Reopen", "accent"), "completed task exposes the reopen action");
  await owner.run("document.querySelector('.todo-filter label:last-child input').click()");
  await until(() => owner.run("Boolean(document.querySelector('.task-status-line [data-completed=true]'))"), "Completed filter preserves matching tasks");
  await owner.run("document.querySelector('.todo-filter label:first-of-type input').click()");
  await until(() => pageButton(owner, "Reopen"), "to-do can reopen after completed state refreshes");
  await until(() => owner.shows("To-do reopened."), "to-do can reopen");
  await until(() => pageButton(owner, "Remove"), "remove the reopened to-do");
  await until(() => owner.shows("Item removed."), "to-do can be removed");

  await choose(owner);
  await save(phrase + " remove");
  await sidebarButton(owner, "Saved");
  await heading(owner, "Saved");
  await until(() => owner.shows(phrase + " remove"), "saved item is available to remove");
  await fillEditor(owner, '.library-search input', phrase + " remove");
  await until(() => owner.run("document.querySelectorAll('.personal-card-list > li').length===1"), "search isolates the saved item to remove");
  await pageButton(owner, "Remove from Saved");
  await until(() => owner.shows("Item removed."), "single removal succeeds");
  await choose(owner);
  await until(() => owner.shows(phrase + " remove"), "single removal preserves the original message");
  await save(phrase + " clear");
  await sidebarButton(owner, "Saved");
  await heading(owner, "Saved");
  await until(() => pageButton(owner, "Clear all saved"), "clear saved asks for confirmation");
  await until(() => exact(owner, "dialog[open]", "button", "Cancel"), "cancel clear saved");
  await until(() => owner.shows(phrase+" clear"), "cancel preserves saved item");
  await pageButton(owner, "Clear all saved");
  await until(() => exact(owner, "dialog[open]", "button", "Clear all saved"), "confirm clear saved");
  await until(() => owner.shows("No saved messages yet"), "clear removes all saved entries");
  await choose(owner);
  await until(() => owner.shows(phrase+" clear"), "clear preserves the original message");

  await sidebarButton(owner, "Directories");
  await heading(owner, "Directories");
  await fillEditor(owner, '.library-search input', "Employee B");
  await until(() => owner.run("document.querySelector('.directory-person h2')?.textContent==='Employee B'"), "people search");
  assert.equal(await decorated(owner, "View profile", "secondary"), true);
  assert.equal(await decorated(owner, "Message", "primary"), true);
  await verifyFit(owner, [1680, 1024, 768, 390]);
  await pageButton(owner, "View profile");
  await until(() => owner.run("document.querySelector('.employee-profile-panel h3')?.textContent==='Employee B'"), "directory reuses profile panel");
  assert.equal(await owner.run("document.querySelector('.employee-profile-panel').textContent.includes('Work email')"), false);
  await owner.run("document.querySelector('.employee-profile-panel header button').click()");
  await pageButton(owner, "Message");
  await until(() => owner.run("document.querySelector('.chat-title h1')?.textContent==='Employee B'"), "directory opens existing DM");
  await sidebarButton(owner, "Directories");
  await heading(owner, "Directories");
  await pageButton(owner, "Channels");
  await fillEditor(owner, '.library-search input', "general");
  await until(() => owner.run("document.querySelector('.directory-channel-name')?.textContent==='general'"), "channel search");
  assert.equal(await decorated(owner, "Open channel", "secondary"), true);
  assert.equal(await decorated(owner, "Create channel", "primary"), true);
  await verifyFit(owner, [1680, 1024, 768, 390]);
  await fillEditor(owner, '.library-search input', "no-matching-channel-filter");
  await until(() => owner.shows("No channels match your filters"), "channel filtering has a helpful empty state");
  await owner.failNextRequest("GET", "*/api/v1/employees?*");
  await pageButton(owner, "People");
  await until(() => owner.run("Boolean(document.querySelector('#directory-view [role=alert] button'))"), "people error can retry");
  await pageButton(owner, "Retry");
  await until(() => owner.run("Boolean(document.querySelector('.directory-person h2'))"), "people reloads after retry");
  // Hold the exact search request so the pending state can be asserted independently of rendering speed.
  await owner.holdRequests("*/api/v1/employees?*q=no-matching-employee-filter");
  try {
    await fillEditor(owner, '#directory-view .library-search input', "no-matching-employee-filter");
    await until(owner.hasHeldRequest, "real employee search request is held");
    await until(() => owner.run("Boolean(document.querySelector('#directory-view .library-skeleton[aria-label=\"Loading people\"]'))"), "people search shows loading state");
    assert.equal(await owner.run("!document.querySelector('#directory-view .directory-person, #directory-view .library-empty')"), true,
      "loading state replaces the previous results without showing an empty state");
  } finally {
    await owner.resumeRequests();
  }
  await until(() => owner.run("document.querySelector('#directory-view .library-empty h2')?.textContent === 'No employees match your filters'"), "people filtering has a helpful empty state");
  assert.equal(await owner.run("!document.querySelector('#directory-view .library-skeleton, #directory-view .directory-person')"), true,
    "the settled empty result replaces the pending state");
  assert.equal(await owner.run("(() => { const tab = document.querySelector('.directory-tabs [role=tab][aria-selected=true]'); tab?.focus(); return document.activeElement === tab; })()"), true,
    "the selected directory tab receives focus before keyboard navigation");
  await owner.call("Input.dispatchKeyEvent", { type:"keyDown", key:"ArrowRight", windowsVirtualKeyCode:39 });
  await owner.call("Input.dispatchKeyEvent", { type:"keyUp", key:"ArrowRight", windowsVirtualKeyCode:39 });
  await until(() => owner.run("document.activeElement === document.querySelector('.directory-tabs [role=tab][aria-selected=true]') && document.activeElement?.textContent==='Channels'"), "directory tabs support arrow-key focus");
  const channelName = ("sidebar-long-channel-" + Date.now().toString(36) + "-").padEnd(64, "x");
  const request = { workspace_id: "f0000000-0000-4000-8000-000000000001", kind: "channel", name: channelName, visibility: "public" };
  assert.equal(await owner.run("fetch('/api/v1/conversations',{method:'POST',headers:{'Content-Type':'application/json'},body:"+
    JSON.stringify(JSON.stringify(request))+"}).then(response=>response.status)"), 201);
  await sidebarButton(peer, "Directories");
  await heading(peer, "Directories");
  await pageButton(peer, "Channels");
  await fillEditor(peer, '.library-search input', channelName);
  await until(() => decorated(peer, "Join channel", "accent"), "eligible public channel exposes its Join action");
  await pageButton(peer, "Join channel");
  await until(() => peer.run("document.querySelector('.chat-title h1')?.textContent==="+JSON.stringify(channelName)), "Join uses the existing channel membership flow");
  await peer.call("Page.bringToFront");
  for (const width of [1680, 1024, 768, 390]) {
    await viewport(peer, width);
    await until(() => peer.run("innerWidth==="+width), "sidebar viewport "+width);
    if (!await peer.run("Boolean(document.querySelector('#workspace-sidebar').getClientRects().length)")) {
      await peer.run("document.querySelector('.topbar .mobile-menu').click()");
      await until(() => peer.run("Boolean(document.querySelector('#workspace-sidebar').getClientRects().length)"), "mobile sidebar opens");
    }
    await verifyHierarchy(peer);
    assert.equal(await peer.run(`(() => {
      const row = [...document.querySelectorAll('.live-sidebar-scroll .conversation-row')].find(item=>item.textContent.includes(${JSON.stringify(channelName)}));
      const label = row.querySelector('.side-conversation-name');
      return row.getAttribute('aria-current')==='page' && getComputedStyle(row).backgroundColor==='rgb(29, 59, 73)' &&
        getComputedStyle(label).textOverflow==='ellipsis' && (innerWidth === 768 || label.scrollWidth > label.clientWidth);
    })()`), true, "long selected channel uses cyan and ellipsis at "+width+" px");
  }
  await peer.run("document.querySelector('#workspace-sidebar .mobile-close').click()");
  await peer.call("Emulation.clearDeviceMetricsOverride");
  await owner.call("Page.bringToFront");
  const hover = await owner.run(`(() => {
    const row = [...document.querySelectorAll('.live-sidebar-scroll .side-group-items .side-action')].find(node=>node.textContent.trim()==='Connect apps');
    row.scrollIntoView({block:'nearest'});
    const r = row.getBoundingClientRect();
    return { x:r.left+r.width/2, y:r.top+r.height/2, background:getComputedStyle(row).backgroundColor };
  })()`);
  await owner.call("Input.dispatchMouseEvent", { type:"mouseMoved", x:hover.x, y:hover.y });
  await until(() => owner.run("Array.from(document.querySelectorAll('.live-sidebar-scroll .side-action:hover')).some(row=>row.textContent.trim()==='Connect apps'&&getComputedStyle(row).backgroundColor!=="+JSON.stringify(hover.background)+")"), "indented Connect apps retains its hover state");
  await pageButton(owner, "User Groups");
  await until(() => owner.shows("User Groups are unavailable"), "groups accurately report availability");
  await pageButton(owner, "Invitations");
  await until(() => owner.shows("Workspace invitations are unavailable"), "invitations accurately report availability");
  await sidebarButton(owner, "Connect apps");
  await heading(owner, "Apps");
  assert.equal(await owner.shows("No connected apps"), true);
  await owner.call("Emulation.setDeviceMetricsOverride", { width: 390, height: 460, mobile: true, deviceScaleFactor: 1 });
  await until(() => owner.run("innerWidth===390"), "mobile sidebar viewport");
  await owner.run("document.querySelector('.topbar .mobile-menu').click()");
  await until(() => owner.run("document.querySelector('.live-sidebar-scroll').scrollHeight>document.querySelector('.live-sidebar-scroll').clientHeight"), "sidebar overflows independently at 390px");
  const railButtonTop = await owner.run("document.querySelector('.employee-rail-button').getBoundingClientRect().top");
  await owner.run("document.querySelector('.live-sidebar-scroll').focus()");
  await owner.call("Input.dispatchKeyEvent", { type:"keyDown", key:"End", windowsVirtualKeyCode:35 });
  await owner.call("Input.dispatchKeyEvent", { type:"keyUp", key:"End", windowsVirtualKeyCode:35 });
  await until(() => owner.run("document.querySelector('.live-sidebar-scroll').scrollTop>0"), "keyboard scrolls sidebar without a scrollbar");
  assert.equal(await owner.run("document.querySelector('.employee-rail-button').getBoundingClientRect().top"), railButtonTop, "sidebar scrolling does not move the rail avatar");
  await sidebarButton(owner, "Directories");
  await heading(owner, "Directories");
  assert.equal(await owner.run("document.querySelector('.workspace-page').getBoundingClientRect().right<=390"), true);
  await owner.call("Emulation.clearDeviceMetricsOverride");
  await choose(owner);
  await choose(peer);
  console.log("Sidebar directories passed ordering, collapse and scroll, stars, private Saved/To-dos, discovery and responsive checks.");
}

