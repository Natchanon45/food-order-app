// Controlled category editor fields, shared by the manager and browser fixture.
export function PosCategoryMetadataFields({sortOrder,active,onSortOrder,onActive,busy=false,requireActive=false,tr}) {
  return <>
    <label className="category-name-field">
      <span>{tr("category_form.sort_order")}</span>
      <input id="categorySortOrder" type="number" min="0" max="1000000" step="1" required
        value={sortOrder} disabled={busy} onChange={event=>onSortOrder(event.target.value)}/>
    </label>
    <label className="category-active-label">
      <input id="categoryActive" type="checkbox" checked={active} disabled={busy || requireActive}
        onChange={event=>onActive(event.target.checked)}/>
      <span>{tr("category_form.active")}</span>
    </label>
    <p className="category-metadata-hint">{tr("category_form.metadata_hint")}</p>
  </>;
}
