import assert from "node:assert/strict";

export async function openAdministration(browser, until) {
  await browser.run("document.querySelector('[data-section=more]').click()");
  await until(() => browser.run("(() => { const button = document.querySelector('button[aria-label=\"Workspace Administration\"]:not([aria-disabled=true])'); if (!button || !button.getClientRects().length) return false; button.click(); return true; })()"), "administration control is ready in More");
  await until(() => browser.run("Boolean(document.querySelector('#workspace-administration'))"), "administration opens");
}

export async function verifyAdministration(browser, until) {
  const shown = text => until(() => browser.shows(text), text);
  const read = label => browser.run("(" + (label => {
    const field = Array.from(document.querySelectorAll("#workspace-administration label")).find(item => item.firstChild?.textContent.trim() === label);
    return field?.querySelector("input,textarea,select")?.value;
  }).toString() + ")(" + JSON.stringify(label) + ")");
  const enter = (label, value) => browser.run("(" + ((label, value) => {
    const labels = Array.from(document.querySelectorAll("#workspace-administration label"));
    const field = labels.find(item => item.firstChild?.textContent.trim() === label)?.querySelector("input,textarea,select");
    if (field instanceof HTMLSelectElement) {
      const option = Array.from(field.options).find(item => item.textContent.trim() === value || item.textContent.trim().startsWith(value + " ·"));
      if (!option) return false;
      field.value = option.value;
      field.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (field) {
      const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    } else return false;
    return true;
  }).toString() + ")(" + JSON.stringify(label) + "," + JSON.stringify(value) + ")");
  const click = text => browser.run("(" + (text => {
    const button = Array.from(document.querySelectorAll("#workspace-administration button")).find(item => (item.getAttribute("aria-label") ?? item.textContent.trim()) === text || item.querySelector("strong")?.textContent === text);
    if (!button || button.matches(":disabled") || !button.getClientRects().length) return false;
    button.click();
    return true;
  }).toString() + ")(" + JSON.stringify(text) + ")");
  const check = (label, value) => until(async () => (await read(label)) === value, label + " is " + value);
  const roleName = "QA role " + Date.now();
  const sales = "Sales QA " + Date.now();

  const openAdmin = () => openAdministration(browser, until);
  await browser.run("document.querySelector('[data-section=more]').click()");
  await until(() => browser.run("Boolean(document.querySelector('button[aria-label=\"Workspace Administration\"]'))"), "owner administration item in More");
  assert.deepEqual(await browser.run("Array.from(document.querySelectorAll('.rail [data-section]'), button=>button.dataset.section)"), ["home", "chat", "work", "people", "me", "more"]);
  assert.equal(await browser.run("Array.from(document.querySelectorAll('#workspace-sidebar button')).some(button=>button.textContent.trim()==='Workspace Administration' || button.getAttribute('aria-label')==='Workspace Administration')"), false);
  await browser.call("Page.bringToFront");
  await browser.run("document.querySelector('.section-card h2').closest('section').querySelector('button').focus()");
  await browser.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await browser.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await until(() => browser.run("(() => {const button=document.querySelector('button[aria-label=\"Workspace Administration\"]');button.focus();return button.matches(':focus-visible') && getComputedStyle(button).outlineStyle==='solid' && button.textContent.trim()==='Workspace Administration';})()"), "keyboard-visible, fully labeled administration control");
  await openAdmin();
  await until(() => browser.run("Boolean(document.querySelector('main#workspace-administration'))"), "dedicated main panel");
  await browser.run("(" + (() => {
    window.adminRoleWrites = 0;
    window.discardRequests = 0;
    window.allowDiscard = false;
    const original = window.fetch;
    window.fetch = (...args) => {
      if (typeof args[0] === "string" && /^\/api\/v1\/roles(?:\/[^?]+)?\?/.test(args[0]) &&
          ["POST", "PATCH", "DELETE"].includes(args[1]?.method)) window.adminRoleWrites++;
      return original(...args);
    };
    window.confirm = () => { window.discardRequests++; return window.allowDiscard; };
  }).toString() + ")()");
  await until(() => click("View Workspace Owner"), "Workspace Owner entry");
  await shown("System role — protected");
  assert.equal(await read("Hierarchy rank"), "100");
  assert.equal(await click("Save Role"), false);
  await shown("Not yet implemented");
  assert.equal(await browser.run("Array.from(document.querySelectorAll('#workspace-administration legend')).find(x=>x.textContent==='Attachments').parentElement.querySelector('input').disabled"), true);

  await click("Back to roles");
  await enter("Search roles", "nonexistent test role");
  await shown("No matching roles.");
  await enter("Search roles", "");
  await browser.run("document.querySelector('.admin-group-toggle').click()");
  await until(() => browser.run("document.querySelector('.admin-group-toggle').getAttribute('aria-expanded')==='false'"), "collapse permission group");
  await browser.run("document.querySelector('.admin-group-toggle').click()");
  await browser.run("Array.from(document.querySelectorAll('.admin-group-actions button')).find(item=>item.textContent==='Select all' && !item.disabled).click()");
  assert.ok(await browser.run("document.querySelectorAll('.admin-permissions input:checked').length > 0"));
  await browser.run("Array.from(document.querySelectorAll('.admin-group-actions button')).find(item=>item.textContent==='Clear all' && !item.disabled).click()");
  assert.equal(await browser.run("document.querySelectorAll('.admin-permissions input:checked').length"), 0);
  await enter("Name", "Unsaved role");
  await enter("Description", "Unsaved description");
  await enter("Color", "#335577");
  await enter("Hierarchy rank", "45");
  await browser.run("Array.from(document.querySelectorAll('#workspace-administration label')).find(x=>x.textContent.trim()==='workspace.view').querySelector('input').click()");
  await click("Cancel");
  await check("Name", "Unsaved role");
  await click("Departments");
  await check("Name", "Unsaved role");
  await browser.click("Home");
  await check("Description", "Unsaved description");
  await browser.click("Sidebar");
  await check("Hierarchy rank", "45");
  await browser.run("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
  await check("Color", "#335577");
  await click("Back to workspace");
  await check("Name", "Unsaved role");
  assert.equal(await browser.run("window.discardRequests"), 5);
  await browser.run("window.allowDiscard = true");
  await click("Cancel");
  await check("Name", "");
  await check("Description", "");
  await check("Color", "#29bce5");
  await check("Hierarchy rank", "30");
  assert.equal(await browser.run("document.querySelectorAll('#workspace-administration input[type=checkbox]:checked').length"), 0);
  assert.equal(await browser.run("window.adminRoleWrites"), 0);
  await enter("Name", "Discard on tab switch");
  await click("Departments");
  await shown("Create department");
  await click("Roles & Permissions");
  await check("Name", "");
  await enter("Name", "Discard with Escape");
  await browser.run("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
  await until(() => browser.run("!document.querySelector('#workspace-administration')"), "Escape closes after confirming discard");
  await openAdmin();
  await check("Name", "");
  await enter("Hierarchy rank", "");
  await check("Hierarchy rank", "");
  await enter("Name", roleName);
  await enter("Hierarchy rank", "100");
  await click("Save Role");
  await shown("Enter a whole number from 1 to 99.");
  await browser.run("(() => {const field=document.querySelector('#workspace-administration input[inputmode=numeric]');field.focus();field.select();})()");
  await browser.call("Input.insertText", { text: "020" });
  await check("Hierarchy rank", "20");
  await enter("Description", "Temporary administration test");
  await enter("Color", "#336699");
  const permission = await browser.run("Array.from(document.querySelectorAll('#workspace-administration label')).find(x=>x.textContent.trim()==='workspace.view')?.querySelector('input')?.click(); true");
  assert.equal(permission, true);
  await click("Save Role");
  await shown("Role created.");
  await check("Name", "");
  await check("Description", "");
  await check("Color", "#29bce5");
  await check("Hierarchy rank", "30");
  assert.equal(await browser.run("document.querySelectorAll('#workspace-administration input[type=checkbox]:checked').length"), 0);

  await until(() => click("Edit " + roleName), "edit saved role");
  await check("Hierarchy rank", "20");
  await enter("Description", "Edited value");
  await click("Save Role");
  await shown("Role updated.");
  await check("Description", "Edited value");
  await enter("Name", "Discard the edited name");
  await enter("Description", "Discard the edited description");
  await enter("Hierarchy rank", "12");
  await enter("Color", "#669944");
  await browser.run("Array.from(document.querySelectorAll('#workspace-administration label')).find(x=>x.textContent.trim()==='workspace.view').querySelector('input').click()");
  const writesAfterSave = await browser.run("window.adminRoleWrites");
  await click("Cancel");
  await check("Name", roleName);
  await check("Description", "Edited value");
  await check("Hierarchy rank", "20");
  await check("Color", "#336699");
  assert.equal(await browser.run("document.querySelectorAll('#workspace-administration input[type=checkbox]:checked').length"), 1);
  assert.equal(await browser.run("window.adminRoleWrites"), writesAfterSave);
  await click("Create new role");
  await enter("Name", roleName);
  await enter("Description", "Preserve on conflict");
  await click("Save Role");
  await shown("Request conflicts with an existing record");
  await check("Description", "Preserve on conflict");

  await click("Departments");
  await click("Create department");
  await enter("Name", sales);
  await click("Save department");
  await shown("Department members");
  await click("Employees");
  await enter("Search by name", "Employee B");
  await until(() => click("Manage Employee B"), "select Employee B");
  assert.equal(await browser.run("document.querySelectorAll('[aria-label=\"Employee directory\"] tbody tr').length"), 1);
  await until(() => enter("Role to assign", "Department Head"), "choose Department Head");
  await until(() => enter("Department scope", sales), "choose Sales department");
  await shown("must be an active member");
  assert.equal(await click("Assign role"), false);
  await click("Add Employee B to " + sales);
  await shown("Employee B is a member of " + sales);
  await until(() => click("Assign role"), "authorized Department Head assignment");
  await shown("Role assigned.");
  await shown("Department · " + sales);

  await click("Departments");
  await until(() => click(sales), "select created department");
  await shown("Employee B");
  await shown("Visible department channels");
  await until(() => enter("Employee", "Employee C"), "Employee C available in department member picker");
  await click("Add member");
  await shown("Department membership added.");
  await until(() => click("Remove Employee C"), "remove explicitly added department member");
  await shown("Department membership removed.");
  await until(() => browser.run("!document.querySelector('[aria-label=\"Remove Employee C\"]')"), "removed membership no longer listed");
  await click("Employees");
  await enter("Search by name", "");
  await until(() => enter("Department", sales), "Employee directory department filter");
  await until(() => browser.run("document.querySelectorAll('[aria-label=\"Employee directory\"] tbody tr').length===1 && Boolean(document.querySelector('[aria-label=\"Manage Employee B\"]'))"), "department filter returns only Employee B");
  await enter("Department", "All departments");
  await enter("Status", "Inactive");
  await shown("No employees match these filters.");
  await enter("Status", "Any status");
  await until(() => click("Manage Employee C"), "select Employee C");
  await until(() => enter("Role to assign", "Intern"), "choose Intern");
  await until(() => click("Assign role"), "authorized Intern assignment");
  await shown("Role assigned.");
  await shown("Intern");
  await browser.run("window.confirm=()=>true");
  await until(() => browser.run("(() => { const button = document.querySelector('#workspace-administration button[aria-label=\"Revoke Employee (Workspace)\"]'); if(!button) return false; button.click(); return true; })()"), "request baseline Employee revocation");
  await shown("Role revoked.");
  await until(() => browser.run("!document.querySelector('#workspace-administration button[aria-label=\"Revoke Employee (Workspace)\"]')"), "baseline assignment removed");
  await click("Audit Logs");
  await until(() => browser.run("Boolean(document.querySelector('[aria-label=\"Audit events\"] table tbody tr'))"), "structured audit events");
  await until(() => enter("Action", "Role assigned"), "audit action filter");
  await until(() => browser.run("Array.from(document.querySelectorAll('[aria-label=\"Audit events\"] th[scope=row]')).every(row=>row.textContent==='Role assigned')"), "visible audit actions match filter");
  await browser.run("document.querySelector('[aria-label=\"Audit events\"] summary').click()");
  assert.equal(await browser.run("Boolean(document.querySelector('[aria-label=\"Audit events\"] details[open]'))"), true);
  await enter("Date", "2001-01-01");
  await shown("No loaded events match these filters.");
  await enter("Date", "");
  await until(() => browser.run("Boolean(document.querySelector('[aria-label=\"Audit events\"] table tbody tr'))"), "cleared audit date");
  await click("Channel Permissions");
  await shown("Channel access policy");
  await until(() => browser.run("Boolean(document.querySelector('#workspace-administration .admin-actions button'))"), "authorized channel policy");
  const visibility = await read("Visibility");
  await enter("Visibility", visibility === "private" ? "Public" : "Private");
  await click("Cancel");
  await check("Visibility", visibility);
  await browser.call("Emulation.setDeviceMetricsOverride", { width: 390, height: 640, deviceScaleFactor: 1, mobile: false });
  assert.equal(await browser.run("document.querySelector('#workspace-administration').getBoundingClientRect().right <= innerWidth"), true);
  await click("Employees");
  await until(() => browser.run("(() => { const panel = document.querySelector('#workspace-administration'); const table = panel.querySelector('.admin-table-scroll'); return table && table.scrollWidth > table.clientWidth && panel.scrollWidth <= panel.clientWidth + 1; })()"), "narrow directory table scrolls within the panel");
  await until(() => click("Roles & Permissions"), "select roles on narrow layout");
  await until(() => enter("Name", "Preserve while using the mobile sidebar"), "enter mobile role draft");
  await until(() => browser.run("document.querySelector('.rail-sidebar')?.getAttribute('aria-expanded')==='false'"), "mobile sidebar toggle is closed");
  await browser.click("Sidebar");
  await until(() => browser.run("document.querySelector('.rail-sidebar')?.getAttribute('aria-expanded')==='true'"), "mobile sidebar toggle expands");
  await browser.click("Sidebar");
  await check("Name", "Preserve while using the mobile sidebar");

  await browser.call("Emulation.clearDeviceMetricsOverride");
  await click("Back to workspace");
  if (await browser.run("document.querySelector('.rail-sidebar')?.getAttribute('aria-expanded')==='false'")) await browser.click("Sidebar");
  await until(() => browser.run("Array.from(document.querySelectorAll('.conversation-row')).length >= 2"), "sidebar has a second conversation");
  await browser.run("Array.from(document.querySelectorAll('.conversation-row')).find(row=>row.getAttribute('aria-current')!=='page').click()");
  await openAdmin();
  await shown("Roles & Permissions");
  assert.equal(browser.duplicateKeyWarnings(), 0);
  assert.equal(browser.clientErrors(), 0);
  console.log("RBAC administration passed role reset/edit/conflict, protected and reserved permissions, Sales assignment, Intern revocation, narrow layout, and conversation navigation.");
}

export async function verifyAdminRevocation(owner, employee, until, employeeId, departmentOnly = false) {
  const assignment = await owner.run("(" + (async employeeId => {
    const { workspaceId } = await fetch("/api/mvp/session").then(response => response.json());
    const query = "?workspace_id=" + workspaceId;
    const roles = await fetch("/api/v1/roles" + query).then(response => response.json());
    const role = roles.find(item => item.system && item.name === "IT Administrator");
    const path = "/api/v1/members/" + employeeId + "/roles";
    const response = await fetch(path + query, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role_id: role.id }),
    });
    return { id: (await response.json()).id, status: response.status };
  }).toString() + ")(" + JSON.stringify(employeeId) + ")");
  assert.equal(assignment.status, 200);
  assert.ok(assignment.id);
  const control = "'button[aria-label=\"Workspace Administration\"]'";
  await employee.run("document.querySelector('[data-section=more]').click()");
  await until(() => employee.run("Boolean(document.querySelector(" + control + "))"), "granted admin receives More item");
  await until(async () => {
    if (await employee.run("Boolean(document.querySelector('#workspace-administration'))")) return true;
    await employee.run("document.querySelector(" + control + ")?.click()");
    return false;
  }, "granted administration opens");
  if (departmentOnly) {
    await employee.click("Audit Logs");
    await until(() => employee.run("Boolean(document.querySelector('#workspace-administration select option[value=\"\"]'))"), "workspace audit scope is initially authorized");
  }
  const status = await owner.run("(" + (async (employeeId, assignmentId) => {
    const { workspaceId } = await fetch("/api/mvp/session").then(response => response.json());
    return fetch("/api/v1/members/" + employeeId + "/roles/" + assignmentId + "?workspace_id=" + workspaceId,
      { method: "DELETE" }).then(response => response.status);
  }).toString() + ")(" + JSON.stringify(employeeId) + "," + JSON.stringify(assignment.id) + ")");
  assert.equal(status, 204);
  if (departmentOnly) {
    await until(() => employee.run("(() => {const panel=document.querySelector('#workspace-administration');const select=panel?.querySelector('select');return Boolean(panel && select?.value && !select.querySelector('option[value=\"\"]'));})()"),
      "partial revocation keeps only the department audit scope");
    assert.equal(await employee.run("(async()=>{const {workspaceId}=await fetch('/api/mvp/session').then(r=>r.json());return fetch('/api/v1/audit-logs?workspace_id='+workspaceId).then(r=>r.status)})()"),403);
  } else {
    await until(() => employee.run("!document.querySelector(" + control + ") && !document.querySelector('#workspace-administration')"), "revocation closes the open panel");
    await verifyNoAdmin(employee);
  }
}

export async function verifyNoAdmin(browser) {
  await browser.run("document.querySelector('[data-section=more]').click()");
  assert.equal(await browser.run("Boolean(document.querySelector('button[aria-label=\"Workspace Administration\"], #workspace-administration'))"), false);
  assert.equal(await browser.run("(async()=>{const {workspaceId}=await fetch('/api/mvp/session').then(r=>r.json());return fetch('/api/v1/roles?workspace_id='+workspaceId).then(r=>r.status)})()"), 403);
  assert.equal(browser.duplicateKeyWarnings(), 0);
  assert.equal(browser.clientErrors(), 0);
}
