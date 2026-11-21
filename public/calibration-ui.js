(() => {
  const card = document.createElement('article');
  card.className = 'card calibration';
  card.innerHTML = `
    <header>
      <p class="evidence-label">Observational Preview</p>
      <h2>Estimate a price from sales history</h2>
      <p class="muted">Fit one SKU using daily observations. The fitted relationship and quote stay in this preview.</p>
    </header>
    <form id="calibration-form">
      <div class="form-grid">
        <label>Sales history JSON<input id="calibration-file" type="file" accept=".json,application/json" aria-describedby="calibration-requirements" required></label>
        <label>Inventory SKU<input id="calibration-sku" required maxlength="64"></label>
        <label>Target units to sell<input id="calibration-target" type="number" min="0.001" step="any" required></label>
        <label>Horizon in hours<input id="calibration-hours" type="number" min="0.01" max="24" step="any" required></label>
      </div>
      <p id="calibration-requirements" class="muted">Use 70–1,000 daily rows and at least 70 in-stock, non-promotion days. The model needs positive sales and price variation on comparable weekdays.</p>
      <details><summary>History format and model limits</summary>
        <p>Accepts an array or an object with an observations array. Use one row per store date and SKU. Required fields are <code>sku</code>, <code>date</code> (YYYY-MM-DD), <code>units</code>, <code>price_paise</code>, <code>exposure_hours</code>, <code>stockout</code> and <code>promotion</code>. Use true or false for the last two fields.</p>
        <p>Keep zero-sale days in the file. This log-demand model needs a different estimator when eligible days include zero sales. Weekday controls and a 14-day holdout test model fit. Historical patterns alone cannot establish a causal price effect.</p>
      </details>
      <button type="submit" class="primary">Estimate price</button>
    </form>
    <p id="calibration-status" role="status"></p>
    <section id="calibration-result" aria-labelledby="calibration-outcome" hidden>
      <h3 id="calibration-outcome"></h3>
      <p id="calibration-explanation"></p>
      <dl class="calibration-metrics"></dl>
      <p id="calibration-assumptions" class="muted"></p>
      <details><summary>Model diagnostics and assumptions</summary><pre id="calibration-diagnostics"></pre></details>
    </section>`;
  document.querySelector('#planner').append(card);

  const get = id => card.querySelector('#'+id);
  const form = get('calibration-form');
  const status = get('calibration-status');
  const output = get('calibration-result');
  const money = new Intl.NumberFormat('en-IN', {style:'currency', currency:'INR'});
  const count = new Intl.NumberFormat('en-IN', {maximumFractionDigits:2});
  const percent = new Intl.NumberFormat('en-IN', {style:'percent', maximumFractionDigits:1});
  let inputRevision = 0;
  const outcomes = {
    target_reachable: 'Target reachable within the price corridor',
    target_exceeded_at_ceiling: 'Target met at the price ceiling',
    unreachable_below_floor: 'Target unreachable at the price floor'
  };

  function render(result, synthetic) {
    const {solution, model} = result;
    const quote = solution.pricePaise == null ? 'No permitted quote' : money.format(solution.pricePaise/100);
    get('calibration-outcome').textContent = outcomes[solution.status] || 'Price estimate';
    get('calibration-explanation').textContent = solution.pricePaise == null
      ? 'At the permitted floor of '+money.format(solution.bestPermittedPricePaise/100)+', estimated demand remains below the target. Review target units or horizon.'
      : 'Highest permitted price that reaches the target under this fitted model.';
    const metrics = [
      ['Preview price', quote],
      ['Expected / target units', count.format(solution.expectedUnits)+' / '+count.format(solution.targetUnits)],
      ['Estimated elasticity', count.format(model.elasticity)],
      ['Approx. 95% interval', model.interval_95_approx.map(n => count.format(n)).join(' to ')],
      ['Holdout error (WAPE)', percent.format(model.holdout_wape)],
      ['Training / holdout / excluded', [model.training_rows, model.holdout_rows, model.excluded_rows].join(' / ')]
    ];
    output.querySelector('dl').replaceChildren(...metrics.map(([label, value]) => {
      const cell = document.createElement('div');
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = label;
      detail.textContent = value;
      cell.append(term, detail);
      return cell;
    }));
    get('calibration-assumptions').textContent = (synthetic ? 'Synthetic Demo · ' : 'Uploaded history · ')+
      'Current-weekday hourly rate across the horizon. Saved prices and operational policy stay as recorded.';
    get('calibration-diagnostics').textContent = JSON.stringify(result, null, 2);
    output.hidden = false;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    if (button.disabled) return;
    const revision = inputRevision;
    button.disabled = true;
    form.setAttribute('aria-busy', 'true');
    output.hidden = true;
    status.classList.remove('error');
    status.textContent = 'Checking sales history and solving the price…';
    try {
      const file = get('calibration-file').files[0];
      if (!file || file.size > 900000) throw Error('Choose a JSON file up to 900 KB.');
      let parsed;
      try { parsed = JSON.parse(await file.text()); }
      catch { throw Error('This file contains invalid JSON. Check the file format and upload it again.'); }
      const rows = Array.isArray(parsed) ? parsed : parsed?.observations;
      if (!Array.isArray(rows) || rows.length < 70 || rows.length > 1000) {
        throw Error('Provide 70–1,000 daily rows for one SKU.');
      }
      const result = await request('/api/calibration/quote', {
        sku: get('calibration-sku').value.trim(),
        rows,
        target_units: get('calibration-target').valueAsNumber,
        horizon_hours: get('calibration-hours').valueAsNumber
      });
      if (revision !== inputRevision) return;
      render(result, parsed?.provenance?.synthetic === true || rows.some(row => row?.synthetic === true));
      status.textContent = get('calibration-outcome').textContent+'. Observational Preview.';
    } catch (error) {
      if (revision !== inputRevision) return;
      status.classList.add('error');
      status.textContent = 'No preview available. '+error.message;
    } finally {
      button.disabled = false;
      form.removeAttribute('aria-busy');
    }
  });

  form.addEventListener('input', () => {
    inputRevision++;
    if (output.hidden && !status.textContent) return;
    output.hidden = true;
    status.classList.remove('error');
    status.textContent = 'Inputs changed. Estimate again to see the updated result.';
  });
})();
