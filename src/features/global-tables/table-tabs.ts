export const TABLE_TABS = ["structure", "data", "recycle"] as const;

export type TableTab = (typeof TABLE_TABS)[number];

export function isTableTab(value: string): value is TableTab {
  return (TABLE_TABS as readonly string[]).includes(value);
}

export function tableTabHref(tableId: string, tab: TableTab): string {
  return `/app/tables/${tableId}/${tab}`;
}
