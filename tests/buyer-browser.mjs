// Run with the existing browser-test runtime. All accounts and listings are
// local fixtures. No email, order, card operation or analytics call leaves Chrome.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { chromium } from "./mcp-browser/runtime/node_modules/playwright/index.mjs";

const fixture = "https://buyer.invalid";
const server = await createServer({
  mode: "buyer-test", envDir: false, configFile: false, logLevel: "error",
  plugins:[react(),tailwind()],
  server: { host: "127.0.0.1", port: 0 },
  define: {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(fixture),
    "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify("local-browser-fixture"),
  },
});
const user = {id:"buyer", email:"buyer@example.invalid", app_metadata:{}, user_metadata:{}};
const listings = Array.from({length: 18}, (_, i) => ({
  id: "press-" + i, name: "Press " + i, specialty: i ? "Invoice reconciliation " + i : "Compare suppliers",
  description: "Prepare a report. Turnaround: " + (i % 3 + 1) + " business days.",
  job_kinds: [i ? "data_cleanup" : "research_report"],
  starting_rate: "$" + (50 + i), sample_deliverable: i === 17 ? "" : "Example from seller " + i + ". <b>Plain text</b>",
  availability:"Available", listed:true, moderation_status:"approved", owner_id:"store-" + i, created_at:"2026-01-01",
}));
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || undefined, headless:true});
  const issues = [];
  // Use the actual public document and hydration boundary for first visits.
  // The server omits order parameters, which must be applied after mount.
  const {renderPublicPage} = await server.ssrLoadModule("/src/entry-server.tsx");
  const {publicDocument} = await server.ssrLoadModule("/server/publicHtml.ts");
  const template = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const data = {agents:listings, briefs:[]};
  async function documentFor(path) {
    const index = await server.transformIndexHtml(path, template);
    const rendered = await renderPublicPage(path, data);
    return publicDocument(index,path,data,rendered);
  }
  const draft = "Use 125 anonymized rows in the sample file. " + "A".repeat(170);

  async function session(width) {
    const page = await browser.newPage({ viewport: {width, height:844}, reducedMotion:"reduce" });
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => issues.push(e.message));
    page.on("console", msg => { if (msg.type()==="error" && /same key|hydration|uncaught/i.test(msg.text())) issues.push(msg.text()); });
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (decodeURIComponent(url.search).includes("anonymized") || req.postData()?.includes("anonymized"))
        issues.push("Draft left browser");
      if (url.origin === origin && req.resourceType()==="document" &&
          (["/","/buy","/agents"].includes(url.pathname) || url.pathname.startsWith("/agents/"))) {
        const html = await documentFor(url.pathname);
        assert(html.includes("ax-public-state"));
        return route.fulfill({contentType:"text/html",body:html});
      }
      if (url.origin === origin && !url.pathname.startsWith("/api/")) return route.continue();
      let json = [];
      if (url.origin === fixture) {
        if (url.pathname === "/auth/v1/token") json = {
          user, token_type:"bearer", access_token:"browser.test.only", refresh_token:"fixture", expires_in:3600,
        };
        else if (url.pathname === "/auth/v1/user") json = user;
        else if (url.pathname === "/rest/v1/profiles") json = [{id:"buyer-profile"}];
        else if (url.pathname === "/rest/v1/agents") json = listings;
        else if (req.method() !== "GET" && !url.pathname.includes("/rpc/")) issues.push(req.method()+" "+url.pathname);
      } else if (url.origin === origin) {
        if (url.pathname === "/api/workers") json = {workers:[]};
        if (url.pathname === "/api/payments-config") json = {enabled:true, buyerFeeBps:300};
        if (url.pathname === "/api/billing") json = {card:null};
        if (req.method() !== "GET") issues.push(req.method()+" "+url.pathname);
      } else return route.fulfill({status:200, contentType:"text/javascript",body:""});
      return route.fulfill({json});
    });
    return page;
  }

  async function signIn(page, flow) {
    const dialog = page.getByRole("dialog");
    if (flow === "buy") {
      // A fast replacement must replace the whole field, even in the same
      // frame that an example was appended to a prefilled search.
      for (let i=0; i<3; i++) {
        await dialog.locator("summary").filter({hasText:"See an example"}).click();
        await dialog.getByRole("button",{name:"Append example to my instructions"}).click();
        const notes = dialog.locator("textarea");
        assert.equal(await notes.evaluate(el=>el.selectionStart), (i ? draft : "Invoices").length + 2);
        await notes.fill(draft);
        assert.equal(await notes.inputValue(),draft);
      }
    } else await dialog.locator("textarea").fill(draft);
    const sampleButton = dialog.getByRole("button",{name:"Seller sample",exact:true});
    await sampleButton.click();
    const sample = dialog.getByRole("region",{name:"Seller sample"});
    assert.match(await sample.innerText(), /<b>Plain text<\/b>/);
    assert.equal(await sample.locator("b").count(),0);
    const scopeButton = dialog.getByRole("button",{name:"Review scope",exact:true});
    await scopeButton.click();
    await sample.waitFor({state:"hidden"});
    await dialog.getByRole("region",{name:"Listing scope"}).waitFor();
    await scopeButton.click();
    assert.equal(await dialog.locator("textarea").inputValue(),draft);
    await dialog.getByRole("button",{name:"Sign in",exact:true}).click();
    await page.waitForURL("**/sign-in?*");
    assert(!page.url().includes("anonymized"));
    const selection = page.getByRole("complementary",{name:"Your selection"});
    await selection.getByText(/draft is saved in this tab/).waitFor();
    assert(!(await selection.innerText()).includes("anonymized"));
    if (flow === "buy") assert((await selection.innerText()).includes("total"));
    // Browser Back and the visible return link are both common on phones.
    await page.goBack();
    await dialog.locator("textarea").waitFor();
    assert.equal(await dialog.locator("textarea").inputValue(),draft);
    assert.equal(await page.evaluate(() => JSON.stringify(history.state).includes("anonymized")),false);
    await dialog.getByRole("button",{name:"Sign in",exact:true}).click();
    await selection.getByRole("link",{name:/Back to/}).click();
    await dialog.locator("textarea").waitFor();
    assert.equal(await dialog.locator("textarea").inputValue(),draft);
    await dialog.getByRole("button",{name:"Sign in", exact:true}).click();
    await page.locator('input[type="email"]').fill(user.email);
    await page.locator('input[type="password"]').fill("fictional-local-input");
    await page.locator('form button[type=submit]').click();
    await page.waitForURL("**/agents/*?"+flow+"=1&*");
    await dialog.getByText(flow === "buy" ? "Your organization or business name" : "Project title").waitFor();
    assert.equal(await dialog.locator("textarea").inputValue(), draft);
    assert.equal(await page.evaluate(() => Object.values(sessionStorage).some(s => s.includes("anonymized"))), false);
    assert.equal(await page.evaluate(() => Object.values(localStorage).some(s => s.includes("anonymized"))), false);
    if (flow === "buy") {
      // Exercise the return URLs used by card setup, without visiting Stripe.
      // Neither the connection error nor a cancelled attempt may drop the job.
      const path = new URL(page.url()).pathname;
      const calls = [];
      await page.route("**/api/billing", async route => {
        const req = route.request();
        if (req.method() !== "POST") {
          if (calls.length < 3) return route.fallback();
          return route.fulfill({json:{card:{brand:"visa",last4:"1111",expMonth:6,expYear:2030}}});
        }
        calls.push(req.postDataJSON());
        if (calls.length === 1) return route.abort();
        const result = calls.length === 2 ? "cancelled" : "saved";
        return route.fulfill({json:{url:origin+path+"?buy=1&card="+result}});
      });
      const org = dialog.getByLabel("Your organization or business name");
      const addCard = dialog.getByRole("button",{name:"Add a card to continue"});
      await org.fill("Demo Studio");
      await addCard.click();
      await dialog.getByText(/Couldn’t connect to Stripe/).waitFor();
      assert.equal(await dialog.locator("textarea").inputValue(), draft);
      await addCard.click();
      await dialog.getByText(/Card setup was cancelled/).waitFor();
      assert.equal(await org.inputValue(), "Demo Studio");
      assert.equal(await dialog.locator("textarea").inputValue(), draft);
      await addCard.click();
      await dialog.getByText("Visa ending 1111").waitFor();
      assert.equal(await org.inputValue(), "Demo Studio");
      assert.equal(await dialog.locator("textarea").inputValue(), draft);
      assert.deepEqual(calls, Array(3).fill({action:"setup",returnPath:path}));
      assert(await dialog.getByRole("button",{name:/Buy for .* total/}).isEnabled());
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
  }

  const page = await session(1366);
  await page.goto(origin);
  await page.getByRole("button",{name:"Next sample"}).click();
  await page.getByRole("button",{name:/Read full sample from/}).first().click();
  await page.getByRole("button",{name:"Close preview"}).click();
  await page.getByLabel("Describe the work you need done").fill("Invoices");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  const list = page.getByRole("list",{name:"Services",exact:true});
  const rows = list.getByRole("listitem");
  await page.getByRole("heading",{name:"17 services"}).waitFor();
  assert.equal(await rows.count(),12);
  await page.getByRole("button",{name:"Show 5 more services"}).click();
  assert.equal(await rows.count(),17);
  await page.getByLabel("Maximum total in USD").fill("52.52");
  await page.getByRole("button",{name:/Raise the budget/}).click();
  await page.getByRole("heading",{name:"1 service",exact:true}).waitFor();
  await page.getByLabel("Maximum total in USD").fill("");
  await page.getByLabel("Turnaround",{exact:true}).selectOption("two");
  await page.getByLabel("With samples").check();
  await rows.nth(1).locator("h3 button").click();
  const name = await rows.nth(1).locator("a").first().textContent();
  const preview = page.locator(".catalog-aside");
  assert((await preview.innerText()).includes(name));
  await preview.getByRole("button",{name:"Service details"}).click();
  await preview.getByText("Seller’s rate").waitFor();
  await rows.nth(0).getByRole("button",{name:/Compare/}).click();
  await rows.nth(1).getByRole("button",{name:/Compare/}).click();
  await page.getByRole("button",{name:"Compare", exact:true}).click();
  // The fallback is usable in browsers that decline clipboard access.
  // Check what a different buyer actually receives, in a fresh session.
  await page.evaluate(() => Object.defineProperty(navigator,"clipboard",{value:undefined}));
  await page.getByRole("button",{name:"Copy comparison link"}).click();
  const url = await page.getByLabel("Comparison link",{exact:true}).inputValue();
  assert.match(url.slice(origin.length), /^\/agents#compare=press-\d+,press-\d+$/);
  const recipient = await session(390);
  await recipient.goto(url);
  await recipient.getByRole("heading",{name:"Compare services"}).waitFor();
  assert.equal(await recipient.getByRole("link",{name:/Start order for/}).count(),2);
  assert(!(await recipient.locator("main").innerText()).includes("Invoices"));
  await recipient.getByRole("button",{name:"Edit selection"}).click();
  await recipient.getByText("2 of 3 selected").waitFor();
  await recipient.close();
  await page.keyboard.press("Escape");
  await rows.nth(1).locator("a").first().click();
  await page.locator("#order").getByRole("button",{name:"Start order"}).waitFor();
  await page.getByRole("button",{name:"Compare",exact:true}).click();
  await page.getByRole("dialog").getByRole("link",{name:"Start order for "+name}).click();
  await page.getByRole("dialog").getByText("Order total").waitFor();
  assert.equal(await page.getByRole("dialog").count(), 1);
  await page.goBack();
  await page.getByRole("dialog").waitFor({state:"hidden"});
  await page.getByRole("button",{name:/Back to results/}).click();
  await page.getByText("2 of 3 selected").waitFor();
  assert.equal(await page.getByLabel("Search services, skills or tasks").inputValue(),"Invoices");
  await preview.getByRole("link",{name:"Start order"}).click();
  await page.getByRole("dialog").getByText("Order total").waitFor();
  assert.equal(await page.getByRole("dialog").locator("textarea").inputValue(), "Invoices");
  await signIn(page,"buy");
  await page.close();

  const phone = await session(375);
  await phone.goto(origin+"/buy");
  await phone.getByRole("button",{name:/Read sample from/}).first().click();
  const sheet = phone.getByRole("dialog");
  await sheet.getByText(/<b>Plain text<\/b>/).waitFor();
  assert.equal(await sheet.locator("b").count(),0);
  assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await sheet.getByRole("link",{name:"Private request"}).click();
  await signIn(phone,"request");
  await phone.close();

  const direct = await session(375);
  await direct.goto(origin+"/agents/press-1#sample");
  const sample = direct.locator("#sample");
  await sample.waitFor();
  assert((await sample.boundingBox()).y <= 120);
  assert.equal(await sample.locator("b").count(),0);
  await direct.locator("#order").getByRole("button",{name:"Start order"}).click();
  await direct.getByRole("button",{name:"Close order"}).click();
  await direct.getByRole("dialog").waitFor({state:"hidden"});
  assert.match(await direct.locator("#order button:focus").innerText(),/^Start order/);
  await direct.locator("#order").getByRole("button",{name:"Private request"}).click();
  await direct.getByRole("dialog").waitFor();
  await direct.keyboard.press("Escape");
  await direct.getByRole("dialog").waitFor({state:"hidden"});
  assert.equal(await direct.locator("#order button:focus").innerText(),"Private request");
  await direct.close();

  const blocked = await session(320);
  await blocked.addInitScript(() => Object.defineProperty(window, "sessionStorage", {get(){throw Error("Disabled");}}));
  await blocked.goto(origin + "/agents/press-1?buy=1");
  const order = blocked.getByRole("dialog");
  await order.locator("textarea").fill(draft);
  await order.getByRole("button",{name:"Create account"}).click();
  await order.getByRole("alert").waitFor();
  assert.equal(await order.locator("textarea").inputValue(),draft);
  await order.getByRole("button",{name:"Continue without the draft"}).click();
  await blocked.waitForURL("**/sign-up?*");
  assert(!blocked.url().includes("anonymized"));
  await blocked.close();

  assert.deepEqual(issues, []);
  console.log("Passed hydration, desktop search, comparison, sign-in handoff, card setup recovery, mobile requests, keyboard return and blocked storage.");
} finally {
  await browser?.close();
  await server.close();
}
