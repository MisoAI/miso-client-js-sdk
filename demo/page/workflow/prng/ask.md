---
dependency: 'none'
---

{% raw %}
<style>
#main {
  padding: 1rem;
}
.controls {
  position: sticky;
  top: 1rem;
  z-index: 1;
  width: fit-content;
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-bottom: 1rem;
}
.controls .input-group {
  width: auto;
  background-color: #fff;
  box-shadow: 0 0 5px rgba(0, 0, 0, 0.1);
}
.controls .input-group-text {
  background-color: transparent;
}
.controls .button {
  cursor: pointer;
}
#steps {
  font-size: 0.8125rem;
  table-layout: fixed;
}
#steps th:nth-child(1) { width: 3rem; }
#steps th:nth-child(2) { width: 17%; }
#steps th:nth-child(3) { width: 25%; }
#steps th:nth-child(4) { width: 28%; }
#steps th:nth-child(5) { width: 13%; }
#steps th:nth-child(6) { width: 13%; }
#steps td {
  vertical-align: top;
  overflow-wrap: anywhere;
}
#steps tr[data-type="setup"] td:nth-child(2) { color: #6c757d; }
#steps tr[data-type="resolve"] td:nth-child(2) { color: #0a58ca; }
#steps tr[data-type="tick"] td:nth-child(2) { color: #6f42c1; }
#steps tr[data-type="operation"] td:nth-child(2) { font-weight: 600; }
/* the drain phase: no more user operations, just resolves and ticks */
#steps tr[data-phase="drain"] td:nth-child(1) { background-color: #f1f3f5; }
#steps tr[data-phase="run"] + tr[data-phase="drain"] td { border-top: 2px solid #adb5bd; }
/* the events and their diffs, side by side, spanning two columns
   (the fractions follow the widths of the two header cells) */
.events {
  display: grid;
  grid-template-columns: minmax(0, 25fr) minmax(0, 28fr);
  column-gap: 0.5rem;
}
.events > * {
  padding: 0.375rem 0;
  border-top: 1px dashed #dee2e6;
}
.events > :nth-child(-n + 2) {
  padding-top: 0;
  border-top: none;
}
.events > .full {
  grid-column: 1 / -1;
}
.diff {
  font-family: var(--bs-font-monospace, monospace);
  font-size: 0.6875rem;
  line-height: 1.4;
}
.diff .entry {
  padding-left: 1em;
  text-indent: -1em;
}
.diff .mark {
  font-weight: bold;
}
.diff .path {
  color: #905;
}
.diff .entry[data-type="add"] .mark { color: #198754; }
.diff .entry[data-type="remove"] .mark { color: #dc3545; }
.diff .entry[data-type="change"] .mark { color: #0a58ca; }
.diff .entry[data-type="identity"] {
  color: #b35c00;
  background-color: #fff3e0;
}
.event .head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.375rem;
}
.event .workflow {
  font-family: var(--bs-font-monospace, monospace);
  color: #905;
}
.event .action {
  font-weight: 600;
}
.event.lifecycle .action {
  font-style: italic;
}
.event.lifecycle[data-event="create"] .action { color: #198754; }
.event.lifecycle[data-event="destroy"] .action { color: #dc3545; }
.event .status {
  padding: 0 0.375rem;
  border-radius: 0.5rem;
  font-size: 0.75rem;
  background-color: #eee;
}
.event .status[data-status="loading"] { background-color: #fff3cd; }
.event .status[data-status="ready"] { background-color: #d4edda; }
.event .status[data-status="erroneous"] { background-color: #f8d7da; }
.event .summary {
  color: #555;
  font-family: var(--bs-font-monospace, monospace);
  font-size: 0.75rem;
}
.event details summary {
  font-size: 0.75rem;
  color: #6c757d;
  cursor: pointer;
}
.event pre {
  max-height: 20rem;
  overflow: auto;
  font-size: 0.6875rem;
  margin: 0.25rem 0 0;
  padding: 0.5rem;
  background-color: #f8f9fa;
}
.none, .pending .none {
  color: #adb5bd;
}
.error {
  color: #dc3545;
}
.pending div {
  font-family: var(--bs-font-monospace, monospace);
  font-size: 0.75rem;
}
/* a step that failed a check: the whole row flagged, the failures in red */
#steps tr[data-failed] td {
  background-color: #f8d7da;
}
#steps tr[data-failed] td:first-child {
  background-color: #dc3545;
  color: #fff;
  font-weight: bold;
}
.checks .failure {
  color: #842029;
  font-size: 0.75rem;
  font-weight: 600;
}
.checks .failure + .failure {
  margin-top: 0.25rem;
}
.checks .check {
  font-family: var(--bs-font-monospace, monospace);
  padding: 0 0.25rem;
  border-radius: 0.25rem;
  color: #fff;
  background-color: #dc3545;
}
#result {
  font-weight: bold;
}
/* the special configurations of the run, as its options have them */
#configurations {
  margin-bottom: 1rem;
  font-size: 0.8125rem;
}
#configurations ul {
  margin: 0;
  padding-left: 1.25rem;
  font-family: var(--bs-font-monospace, monospace);
  overflow-wrap: anywhere;
}
</style>
{% endraw %}

<div id="main" data-workflow="ask">
  <div class="controls">
    <div class="input-group">
      <span class="input-group-text">Seed =&nbsp;<span id="seed">...</span></span>
      <span class="input-group-text button" id="copy-seed" title="Copy seed">{% icon "copy" %}</span>
      <span class="input-group-text button" id="lock-seed" title="Lock seed in URL">{% icon "lock" %}</span>
    </div>
    <div class="input-group">
      <span class="input-group-text" id="result">Running...</span>
      <span class="input-group-text">Operations =&nbsp;<span id="operation-count">0</span></span>
      <span class="input-group-text">Steps =&nbsp;<span id="step-count">0</span></span>
      <span class="input-group-text">Events =&nbsp;<span id="event-count">0</span></span>
      <span class="input-group-text">Requests =&nbsp;<span id="request-count">0</span></span>
    </div>
  </div>
  <div id="configurations">
    <strong>Configurations</strong>
    <ul></ul>
  </div>
  <table id="steps" class="table table-bordered table-sm">
    <thead>
      <tr>
        <th>#</th>
        <th>Step</th>
        <th>Data events</th>
        <th>Diff</th>
        <th>Pending requests</th>
        <th>Checks</th>
      </tr>
    </thead>
    <tbody></tbody>
  </table>
</div>

<script async src="{{ '/js/workflow-prng.js' | url }}"></script>
