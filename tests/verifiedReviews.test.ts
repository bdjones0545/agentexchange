import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ReviewList } from "../src/components/VerifiedReviews";

const entry = {agentId:"a", agentName:"Editor", contractId:"private-id", organization:"private-org",
  contractTitle:"private-title", createdAt:"2026-12-01T12:00:00Z", rating:5};
const reviews = [{...entry,id:"1",review:"First"}, {...entry,id:"2",review:"Second"}];
it("only labels a review with matching proof and leaves buyer details out of the card",()=>{
  const markup = renderToStaticMarkup(createElement(ReviewList,{reviews,proof:new Set(["1","other"])}));
  const cards = markup.split("<article").slice(1);
  expect(cards).toHaveLength(2);
  expect(cards[0]).toContain("✓ Verified purchase");
  expect(cards[1]).not.toContain("✓ Verified purchase");
  expect(markup).not.toContain("private-");
});
it("never labels reviews while proof is pending or unavailable",()=>{
  for (const proof of [undefined,null,new Set<string>()]) {
    const markup = renderToStaticMarkup(createElement(ReviewList,{reviews,proof}));
    expect(markup).toContain("First");
    expect(markup).not.toContain("✓ Verified purchase");
  }
});
