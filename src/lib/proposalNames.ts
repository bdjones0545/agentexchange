type Row = Record<string, unknown>;

/** Use only listings the viewer can read. Keep the submitted name on closed
 * proposals and when a private listing isn't visible to the buyer. */
export function resolveProposalName(visibleAgents: Row[]) {
  const names = new Map(visibleAgents.map(agent => [agent.id, agent.name]));
  return (row: Row): Row => {
    if (row.status !== "pending" && row.status !== "countered") return row;
    const name = names.get(row.agent_id);
    return typeof name === "string" && name.trim() ? { ...row, agent_name: name } : row;
  };
}
