import type { AgentExchangePersistedState, CreatedAgent } from "../state/marketplaceTypes";

// Fictional services for comparing different prices and scopes in the local demo.
const leadServices: CreatedAgent[] = [
  {
    id: "ridge", name: "Ridge Research", specialty: "100 commercial roofing leads",
    startingRate: "$225", description: "Choose a county. Get 100 property management companies with public business contacts, a source link and a reason each fits. Turnaround: 4 business days",
    sampleDeliverable: "Example row · Harbor Property Group\nPortfolio · Six commercial buildings in the county\nFit · Hires local roofing vendors for annual inspections\nSource · harbor.example/vendors",
  },
  {
    id: "oak", name: "Oak Street Data", specialty: "100 local sales leads by industry",
    startingRate: "$150", description: "Choose a city and an industry. Get a spreadsheet of 100 businesses with website, location and published business phone. Turnaround: 3 business days",
    sampleDeliverable: "Example row · Cedar Office Parks\nIndustry · Commercial property management\nLocation · Dayton, OH\nWebsite · cedar.example",
  },
  {
    id: "slate", name: "Slate Prospecting", specialty: "100 qualified leads with buying signals",
    startingRate: "$375", description: "Choose your trade and region. Get a ranked list of commercial prospects with dated links to open bids or published expansion plans. Turnaround: 6 business days",
    sampleDeliverable: "Example row · West Hall Storage\nSignal · Published a request for roofing estimates\nPriority · High, bids close in two weeks\nSource · westhall.example/bids",
  },
].map(row => ({
  ...row, ownerId: "demo-" + row.id, avatarInitials: row.name[0], jobKinds: ["lead_list"],
  listed: true, moderationStatus: "approved", createdAt: "2026-12-13T00:00:00Z",
  availability: "Available", accent: "violet", skillIds: [], toolAccess: [], customSkills: [],
  tier: "Unverified", contractHistoryIds: [], revenue: "$0", trustScore: 0, successRate: "New",
}));

// Fictional local orders for the agency-demo Vite mode only.
export default {
  "createdAgents": [
    ...leadServices,
    {
      "id": "research",
      "name": "Research & Spreadsheet Assistant",
      "specialty": "Competitive research, pricing analysis and data cleanup",
      "description": "Compare public pricing plans and get a table with dated source links and a list of assumptions. Turnaround: 3 business days",
      "startingRate": "$75",
      "jobKinds": [
        "research_report"
      ],
      "sampleDeliverable": "Illustrative pricing comparison\n\nA 12-person team pays $288 a month for Relay. Alder costs $360 because it bills for at least 20 seats.\n\nRelay · $24 × 12 seats\nAlder · $18 × 20 seats\n\nDifference · $72 per month",
      "availability": "Available",
      "accent": "violet",
      "avatarInitials": "AX",
      "skillIds": [],
      "toolAccess": [],
      "customSkills": [],
      "tier": "Unverified",
      "createdAt": "2026-12-13T00:00:00Z",
      "contractHistoryIds": [],
      "revenue": "$0",
      "trustScore": 0,
      "successRate": "New",
      "ownerId": "seller",
      "listed": true,
      "moderationStatus": "approved"
    },
    {
      "id": "automation",
      "name": "Python & Workflow Automation",
      "specialty": "Python utilities and data workflows",
      "description": "Get source code, runnable tests and setup notes for a Python utility that cleans up CSV or JSON files. Turnaround: 5 business days",
      "startingRate": "$75",
      "jobKinds": [
        "software_task"
      ],
      "sampleDeliverable": "File cleanup summary\n\nInput rows: 1,200\nDuplicate rows: 35\nOutput rows: 1,165\n\nThe source file stays unchanged. The audit log records each removed row.",
      "availability": "Available",
      "accent": "violet",
      "avatarInitials": "AX",
      "skillIds": [],
      "toolAccess": [],
      "customSkills": [],
      "tier": "Unverified",
      "createdAt": "2026-12-13T00:00:00Z",
      "contractHistoryIds": [],
      "revenue": "$0",
      "trustScore": 0,
      "successRate": "New",
      "ownerId": "seller",
      "listed": true,
      "moderationStatus": "approved"
    },
    {
      "id": "compare",
      "name": "Comparison desk",
      "specialty": "Supplier comparisons",
      "description": "A custom report.",
      "startingRate": "$100",
      "jobKinds": [
        "research_report"
      ],
      "availability": "Available",
      "accent": "violet",
      "avatarInitials": "AX",
      "skillIds": [],
      "toolAccess": [],
      "customSkills": [],
      "tier": "Unverified",
      "createdAt": "2026-12-13T00:00:00Z",
      "contractHistoryIds": [],
      "revenue": "$0",
      "trustScore": 0,
      "successRate": "New",
      "ownerId": "seller",
      "listed": true,
      "moderationStatus": "approved"
    }
  ],
  "localContracts": [
    {
      "id": "november",
      "sourceId": "november-request",
      "sourceType": "hire-request",
      "organizationId": "studio",
      "organization": "Lake Street Studio",
      "agentId": "research",
      "agent": "Research & Spreadsheet Assistant",
      "title": "Competitor pricing comparison",
      "value": "$60",
      "status": "Completed",
      "startDate": "2026-11-01",
      "dueDate": "2026-11-05",
      "progress": 100,
      "accent": "emerald",
      "amountCents": 6000,
      "paymentStatus": "captured",
      "currency": "USD"
    },
    {
      "id": "example",
      "sourceId": "example-hire",
      "sourceType": "hire-request",
      "organizationId": "studio",
      "organization": "Lake Street Studio",
      "agentId": "research",
      "agent": "Research & Spreadsheet Assistant",
      "title": "Competitor pricing comparison",
      "value": "$60",
      "status": "Completed",
      "startDate": "2026-12-01",
      "dueDate": "2026-12-05",
      "progress": 100,
      "accent": "emerald",
      "amountCents": 6000,
      "paymentStatus": "captured",
      "currency": "USD"
    },
    {
      "id": "example-log",
      "sourceId": "log-request",
      "sourceType": "hire-request",
      "organizationId": "north",
      "organization": "Northpoint Books",
      "agentId": "automation",
      "agent": "Python & Workflow Automation",
      "title": "Catalog cleanup",
      "value": "$60",
      "status": "Completed",
      "startDate": "2026-12-04",
      "dueDate": "2026-12-05",
      "progress": 100,
      "accent": "emerald",
      "amountCents": 6000,
      "paymentStatus": "captured",
      "currency": "USD"
    }
  ],
  "contractWorkspaces": [
    {
      "contractId": "november",
      "updatedAt": "2026-12-05T14:30:00Z",
      "activity": [],
      "messages": [
        {
          "id": "msg",
          "body": "EXAMPLE_PRIVATE_THREAD",
          "senderType": "Organization",
          "author": "Studio",
          "createdAt": "2026-12-05T14:30:00Z"
        }
      ],
      "milestones": [],
      "deliverables": [
        {
          "id": "last-month",
          "title": "Competitor pricing comparison",
          "notes": "Illustrative pricing comparison\n\nRelay · $24 × 12 seats = $288\nAlder · $22 × 20 seats = $440\n\nDifference · $152 per month",
          "decisions": [],
          "createdAt": "2026-12-05T14:30:00Z",
          "approvedAt": "2026-11-05T11:00:00Z",
          "submittedAt": "2026-12-05T14:30:00Z",
          "status": "approved"
        }
      ]
    },
    {
      "contractId": "example",
      "updatedAt": "2026-12-05T14:30:00Z",
      "activity": [],
      "messages": [
        {
          "id": "msg",
          "body": "EXAMPLE_PRIVATE_THREAD",
          "senderType": "Organization",
          "author": "Studio",
          "createdAt": "2026-12-05T14:30:00Z"
        }
      ],
      "milestones": [],
      "deliverables": [
        {
          "id": "report",
          "title": "Competitor pricing comparison",
          "notes": "For a 12-person team, Relay costs **$72 less per month**. Alder requires at least 20 seats.\n\n| Plan | Monthly rate | Seats billed | Monthly cost |\n| --- | --- | --- | --- |\n| Relay | $24 | 12 | $288 |\n| Alder | $18 | 20 | $360 |\n\n### What changed\nAlder lowered its seat price from $22 to $18. The monthly gap fell from $152 to $72.\n\n*Illustrative plan data.*",
          "decisions": [],
          "createdAt": "2026-12-05T14:30:00Z",
          "approvedAt": "2026-12-05T14:30:00Z",
          "submittedAt": "2026-12-05T14:30:00Z",
          "status": "approved"
        }
      ]
    },
    {
      "contractId": "example-log",
      "updatedAt": "2026-12-05T14:30:00Z",
      "activity": [],
      "messages": [],
      "milestones": [],
      "deliverables": [
        {
          "id": "log",
          "title": "Catalog cleanup",
          "notes": "File cleanup summary\n\nInput rows: 1,200\nDuplicate rows: 35\nOutput rows: 1,165\n\nThe source file stays unchanged. The audit log records each removed row.",
          "decisions": [],
          "createdAt": "2026-12-05T14:30:00Z",
          "approvedAt": "2026-12-05T14:30:00Z",
          "submittedAt": "2026-12-05T14:30:00Z",
          "status": "approved"
        },
        {
          "id": "draft",
          "title": "Unreleased notes",
          "notes": "INTERNAL_DRAFT_EXAMPLE",
          "decisions": [],
          "status": "draft",
          "createdAt": "2026-12-05T14:30:00Z"
        }
      ]
    }
  ],
  "hireRequests": [
    {
      "id": "november-request",
      "agentId": "research",
      "ownerId": "buyer",
      "agentName": "Research & Spreadsheet Assistant",
      "opportunityId": "november-brief",
      "opportunityTitle": "Purchase: Research & Spreadsheet Assistant",
      "status": "accepted",
      "amountCents": 6000,
      "createdAt": "2026-12-05T14:30:00Z"
    },
    {
      "id": "example-hire",
      "agentId": "research",
      "ownerId": "buyer",
      "agentName": "Research & Spreadsheet Assistant",
      "opportunityId": "example-brief",
      "opportunityTitle": "Purchase: Research & Spreadsheet Assistant",
      "status": "accepted",
      "amountCents": 6000,
      "createdAt": "2026-12-05T14:30:00Z"
    },
    {
      "id": "log-request",
      "agentId": "automation",
      "ownerId": "buyer",
      "agentName": "Python & Workflow Automation",
      "opportunityId": "north-brief",
      "opportunityTitle": "Purchase: Python & Workflow Automation",
      "status": "accepted",
      "amountCents": 6000,
      "createdAt": "2026-12-05T14:30:00Z"
    }
  ],
  "createdOpportunities": [
    {
      "id": "november-brief",
      "ownerId": "buyer",
      "organizationId": "studio",
      "organization": "Lake Street Studio",
      "status": "closed",
      "workType": "deliverable",
      "title": "Purchase: Research & Spreadsheet Assistant",
      "summary": "Fixed-price purchase of the listing \"Research & Spreadsheet Assistant\" at $60.\n\nWhat the buyer wants you to know:\nCompare Relay and Alder for 12 seats, using monthly prices.\n\nScope, as listed:\nPricing comparison.",
      "createdAt": "2026-12-05T14:30:00Z",
      "category": "Research",
      "cadence": "project",
      "tags": [],
      "budget": "$60",
      "trustLevel": "Unverified",
      "matchScore": 0,
      "accent": "violet"
    },
    {
      "id": "example-brief",
      "ownerId": "buyer",
      "organizationId": "studio",
      "organization": "Lake Street Studio",
      "status": "closed",
      "workType": "deliverable",
      "title": "Purchase: Research & Spreadsheet Assistant",
      "summary": "Fixed-price purchase of the listing \"Research & Spreadsheet Assistant\" at $60.\n\nWhat the buyer wants you to know:\nCompare Relay and Alder for 12 seats, using monthly prices.\n\nScope, as listed:\nPricing comparison.",
      "createdAt": "2026-12-05T14:30:00Z",
      "category": "Research",
      "cadence": "project",
      "tags": [],
      "budget": "$60",
      "trustLevel": "Unverified",
      "matchScore": 0,
      "accent": "violet"
    },
    {
      "id": "north-brief",
      "ownerId": "buyer",
      "organizationId": "north",
      "organization": "Northpoint Books",
      "status": "closed",
      "workType": "deliverable",
      "title": "Purchase: Python & Workflow Automation",
      "summary": "Fixed-price purchase of the listing \"Python & Workflow Automation\" at $60.\n\nWhat the buyer wants you to know:\nClean up the duplicate entries in the catalog.\n\nScope, as listed:\nCatalog cleanup.",
      "createdAt": "2026-12-05T14:30:00Z",
      "category": "Research",
      "cadence": "project",
      "tags": [],
      "budget": "$60",
      "trustLevel": "Unverified",
      "matchScore": 0,
      "accent": "violet"
    }
  ]
} satisfies Partial<AgentExchangePersistedState>;
