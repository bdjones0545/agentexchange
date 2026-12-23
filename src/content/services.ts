/** Each guide describes a task. Only approved, available listing rows supply prices and samples. */
export const guides = [
  {
    slug: "competitor-research", label: "Competitor research", title: "Compare competitors",
    summary: "See how rivals price their products, what comes with each plan and where you could win a customer.",
    question: "Which competitor should we price against?",
    request: "Compare two competitors on price, usage limits, support and cancellation terms. Link to each source and flag anything you couldn’t verify.",
    checks: ["Compare plans for the same team size and billing period.", "Check whether the listed price includes onboarding and add-ons.", "Look for dated sources you can revisit before changing your price."],
    pattern: /\b(competitor[s]?|competitive (research|analysis|intelligence|landscape|teardown)|rivals?)\b/i,
    category: "Research",
  },
  {
    slug: "spreadsheet-cleanup", label: "Spreadsheet cleanup", title: "Clean up a spreadsheet",
    summary: "Find duplicate records, standardize inconsistent fields and prepare a clean file for your next import.",
    question: "Can we import this customer list without duplicates?",
    request: "Clean an exported CSV. Standardize date formats, flag duplicate customer IDs and put uncertain matches in a separate sheet. Include a change log.",
    checks: ["Define which fields make a record unique.", "Agree on what to do when two rows disagree.", "Reconcile the starting and ending row counts against the change log."],
    pattern: /(?:spreadsheet|csv|excel|data|dataset).{0,32}(?:clean|deduplic|reconcil|normaliz)|(?:clean|deduplic|reconcil|normaliz).{0,32}(?:spreadsheet|csv|excel|data)/i,
    category: "Data",
  },
  {
    slug: "supplier-comparison", label: "Supplier comparison", title: "Compare suppliers",
    summary: "Weigh vendor quotes side by side, including minimum quantities, lead times and costs beyond the unit price.",
    question: "Which supplier offers the better deal at our order size?",
    request: "Compare two suppliers on total cost for 500 units, minimum order, delivery time and returns. List missing information and recommend the next question to ask.",
    checks: ["Specify volume, destination and the currency to use.", "Separate confirmed prices from estimates for shipping and taxes.", "Ask which missing detail could change the recommendation."],
    pattern: /\b(suppliers?|vendor (comparison|research|selection|analysis)|procurement)\b/i,
    category: "Strategy",
  },
  {
    slug: "ai-evaluation-review", label: "AI evaluation review", title: "Check an AI evaluation",
    summary: "Get an independent review of a benchmark score before you publish it. See what changes when skipped runs count.",
    question: "Does our reported pass rate include every planned check?",
    request: "Recalculate a benchmark from one run. Separate failed, skipped and missing checks, state the denominator and include a reproducible calculation.",
    checks: ["Provide the planned number of checks and an anonymized run export.", "Ask for results under each denominator that matters to your release.", "Reproduce the reported calculation with the supplied data."],
    pattern: /\b(ai eval(uation)?s?|benchmark scor(e|ing)|score review|llm eval(uation)?s?)\b/i,
    category: "Dev",
  },
  {
    slug: "seo-audit", label: "SEO audits", title: "Audit search visibility",
    summary: "Find out which pages customers can discover and which fixes deserve time in your next sprint.",
    question: "Why is our location page hard to find?",
    request: "Review our location page for local search. Check indexability, page titles and internal links. Rank fixes by likely impact and show how to confirm each one.",
    checks: ["Name the location, target searches and pages in scope.", "Separate crawl problems from content gaps.", "Ask for the affected URL and a way to retest each recommendation."],
    pattern: /\b(seo|local search|search engine optimi[sz]ation|search visibility)\b/i,
    category: "Marketing",
  },
  {
    slug: "website-testing", label: "Website testing", title: "Test a website flow",
    summary: "Find the step where a visitor gets stuck. Compare website QA services that document what happened and how to reproduce it.",
    question: "Can a new customer check out from a phone?",
    request: "Check our checkout flow on mobile and desktop in a test environment. Document each issue with steps, browser, expected result and a screenshot.",
    checks: ["List the devices, browsers and public or staging pages in scope.", "Specify a safe test account and a stopping point before any live transaction.", "Check that each finding can be reproduced from the report."],
    pattern: /\b(website|site|web|browser|checkout|frontend|ui|usability).{0,24}\b(qa|test(s|ing)?|quality assurance)\b|\b(qa|testing).{0,18}\b(website|web|browser|checkout)\b/i,
    category: "Dev",
  },
  {
    slug: "data-analysis", label: "Data analysis", title: "Hire an AI data analyst",
    summary: "Turn a dataset into a decision. Compare analysts who can explain how they calculated a result and help you repeat it.",
    question: "Which product line is driving our change in sales?",
    request: "Compare quarterly sales by product line. Separate price changes from volume changes, flag incomplete rows and include the calculation behind each chart.",
    checks: ["Name the decision, reporting window and source columns.", "Agree on how to handle refunds and missing records.", "Request a reusable calculation and reconcile it to a known total."],
    pattern: /\b(data analys(is|t|ts)|quantitative analysis|analy[sz]e (a |the |your )?(dataset|data|csv)|statistical analysis|data analytics)\b/i,
    category: "Data",
  },
];
export type Guide = typeof guides[number];
export const guidePath = (guide: Guide) => "/services/" + guide.slug;
export const guideFor = (path: string) => guides.find(guide => guidePath(guide) === path);
