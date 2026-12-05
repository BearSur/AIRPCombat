import { html } from '../icons.js';
import { $, hooks, runtime, ui } from '../state.js';

export function resetAskState() {
  ui.ask.questionId = null;
  ui.ask.selected = new Set();
  ui.ask.customText = '';
  ui.ask.minimized = false;
  ui.ask.submitting = false;
}

function activePendingQuestion() {
  if (ui.playing || runtime.playbackQueue.length > 0) return null;
  return ui.battle?.pendingQuestion ?? null;
}

function submitSingleOption(question, index) {
  if (ui.ask.submitting) return;
  const option = question.options[index];
  if (!option) return;
  ui.ask.submitting = true;
  ui.ask.selected = new Set([index]);
  const btn = document.querySelector(`#ask-player .ask-opt[data-opt-idx="${index}"]`);
  if (btn) btn.classList.add('picked');
  void hooks.answerQuestion({
    questionId: question.questionId,
    selectedOptions: [option],
  });
}

function submitCustomSingle(question) {
  if (ui.ask.submitting) return;
  const trimmed = ui.ask.customText.trim();
  if (!trimmed || question.allowCustom === false) return;
  ui.ask.submitting = true;
  void hooks.answerQuestion({
    questionId: question.questionId,
    customText: trimmed,
  });
}

function submitMulti(question) {
  if (ui.ask.submitting) return;
  const selectedOptions = [...ui.ask.selected]
    .sort((a, b) => a - b)
    .map(index => question.options[index])
    .filter(Boolean);
  const customText = question.allowCustom !== false ? ui.ask.customText.trim() : '';
  const total = selectedOptions.length + (customText ? 1 : 0);
  if (total < question.minSelect || total > question.maxSelect) return;
  ui.ask.submitting = true;
  void hooks.answerQuestion({
    questionId: question.questionId,
    ...(selectedOptions.length > 0 ? { selectedOptions } : {}),
    ...(customText ? { customText } : {}),
  });
}

export function handleAskKeydown(event) {
  const question = activePendingQuestion();
  if (!question || ui.ask.submitting) return false;

  if (event.key === 'Escape') {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (activeEl?.id === 'ask-custom-input') {
      activeEl.blur();
      return true;
    }
    if (!ui.ask.minimized) {
      ui.ask.minimized = true;
      renderAskPlayer();
      return true;
    }
    return false;
  }

  if (ui.ask.minimized) return false;
  if (event.target?.closest?.('input, textarea, [contenteditable]')) return false;
  if (!/^[1-9]$/.test(event.key) || event.ctrlKey || event.metaKey || event.altKey) return false;

  const num = Number(event.key);
  if (num <= question.options.length) {
    event.preventDefault();
    const index = num - 1;
    if (question.multiSelect) {
      const hasCustom = question.allowCustom !== false && Boolean(ui.ask.customText.trim());
      if (ui.ask.selected.has(index)) {
        ui.ask.selected.delete(index);
      } else if (ui.ask.selected.size + (hasCustom ? 1 : 0) < question.maxSelect) {
        ui.ask.selected.add(index);
      }
      renderAskPlayer(undefined, { force: true });
    } else {
      submitSingleOption(question, index);
    }
    return true;
  }

  if (question.allowCustom !== false && num === question.options.length + 1) {
    event.preventDefault();
    $('#ask-custom-input')?.focus();
    return true;
  }
  return false;
}

export function renderAskPlayer(container = $('#ask-player'), { force = false } = {}) {
  if (!container) return;
  const question = activePendingQuestion();
  if (!question) {
    if (ui.ask.questionId !== null) resetAskState();
    container.hidden = true;
    container.className = '';
    if (container.innerHTML) container.innerHTML = '';
    return;
  }

  const isNewQuestion = ui.ask.questionId !== question.questionId;
  if (isNewQuestion) {
    resetAskState();
    ui.ask.questionId = question.questionId;
  }

  // 玩家正在输入框打字时，避免无关的后台刷新打断输入焦点与光标。
  const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
  if (!force && !isNewQuestion && !container.hidden && activeEl?.id === 'ask-custom-input') {
    return;
  }

  container.hidden = false;
  container.className = ui.ask.minimized ? 'minimized' : '';

  if (ui.ask.minimized) {
    container.innerHTML = `
      <button type="button" class="ask-minimized" id="ask-reopen">
        <i class="ask-dot" aria-hidden="true"></i>
        <span><b>等待你的决定</b> · 点击展开提问</span>
      </button>
    `;
    const reopen = container.querySelector('#ask-reopen');
    if (reopen) {
      reopen.onclick = () => {
        ui.ask.minimized = false;
        renderAskPlayer(container, { force: true });
      };
    }
    return;
  }

  const isMulti = Boolean(question.multiSelect);
  const allowCustom = question.allowCustom !== false;
  const customIndex = question.options.length + 1;
  const modeHint = isMulti
    ? `多选 · ${question.minSelect}~${question.maxSelect} 项`
    : '点击选项直接提交';

  const optionsHtml = question.options.map((text, index) => {
    const picked = ui.ask.selected.has(index);
    return `
      <button type="button" class="ask-opt${picked ? ' picked' : ''}" data-opt-idx="${index}"${ui.ask.submitting ? ' disabled' : ''}>
        ${isMulti
          ? `<span class="ask-check">${picked ? '✓' : ''}</span>`
          : `<span class="ask-idx">${index + 1}</span>`}
        <span class="ask-opt-text">${html(text)}</span>
        ${isMulti ? '' : '<span class="ask-opt-arrow">↵</span>'}
      </button>
    `;
  }).join('');

  const hasCustomText = Boolean(ui.ask.customText.trim());
  const customRowHtml = allowCustom ? `
    <div class="ask-custom-row${hasCustomText ? ' has-text' : ''}" id="ask-custom-row">
      <span class="ask-idx">${customIndex}</span>
      <input
        type="text"
        class="ask-custom-input"
        id="ask-custom-input"
        placeholder="其他想法…"
        maxlength="500"
        value="${html(ui.ask.customText)}"
        autocomplete="off"${ui.ask.submitting ? ' disabled' : ''}
      >
      <button type="button" class="ask-custom-send" id="ask-custom-send"${!isMulti && hasCustomText && !ui.ask.submitting ? '' : ' hidden'}>发送 ↵</button>
    </div>
  ` : '';

  const totalPickedCount = ui.ask.selected.size + (allowCustom && hasCustomText ? 1 : 0);
  const canConfirmMulti = !ui.ask.submitting
    && totalPickedCount >= question.minSelect
    && totalPickedCount <= question.maxSelect;

  const footHtml = isMulti ? `
    <div class="ask-foot">
      <span class="ask-foot-tip">已选 ${totalPickedCount} / ${question.maxSelect} 项</span>
      <button type="button" class="ask-confirm-btn" id="ask-multi-confirm"${canConfirmMulti ? '' : ' disabled'}>确认提交</button>
    </div>
  ` : '';

  container.innerHTML = `
    <div class="ask-card" role="dialog" aria-label="询问玩家">
      <div class="ask-head">
        <div class="ask-head-l">
          <i class="ask-dot" aria-hidden="true"></i>
          <span class="ask-label">询问玩家</span>
          <span class="ask-mode-hint">· ${modeHint}</span>
        </div>
        <button type="button" class="ask-min-btn" id="ask-minimize" title="收起提问以查看地图">收起看地图</button>
      </div>
      <div class="ask-body">
        <div class="ask-question">${html(question.question)}</div>
        <div class="ask-options">
          ${optionsHtml}
          ${customRowHtml}
        </div>
        ${footHtml}
      </div>
    </div>
  `;

  const minBtn = container.querySelector('#ask-minimize');
  if (minBtn) {
    minBtn.onclick = () => {
      ui.ask.minimized = true;
      renderAskPlayer(container, { force: true });
    };
  }

  for (const button of container.querySelectorAll('.ask-opt')) {
    button.onclick = () => {
      if (ui.ask.submitting) return;
      const index = Number(button.dataset.optIdx);
      if (isMulti) {
        const hasCustom = allowCustom && Boolean(ui.ask.customText.trim());
        if (ui.ask.selected.has(index)) {
          ui.ask.selected.delete(index);
        } else if (ui.ask.selected.size + (hasCustom ? 1 : 0) < question.maxSelect) {
          ui.ask.selected.add(index);
        }
        renderAskPlayer(container, { force: true });
      } else {
        submitSingleOption(question, index);
      }
    };
  }

  const customRow = container.querySelector('#ask-custom-row');
  const customInput = container.querySelector('#ask-custom-input');
  const customSend = container.querySelector('#ask-custom-send');

  if (customRow && customInput) {
    customRow.onclick = event => {
      if (event.target !== customSend) customInput.focus();
    };
    customInput.oninput = () => {
      ui.ask.customText = customInput.value;
      const hasText = Boolean(ui.ask.customText.trim());
      customRow.classList.toggle('has-text', hasText);
      if (customSend && !isMulti) customSend.hidden = !hasText || ui.ask.submitting;
      if (isMulti) {
        const count = ui.ask.selected.size + (hasText ? 1 : 0);
        const tip = container.querySelector('.ask-foot-tip');
        const confirmBtn = container.querySelector('#ask-multi-confirm');
        if (tip) tip.textContent = `已选 ${count} / ${question.maxSelect} 项`;
        if (confirmBtn) {
          confirmBtn.disabled = ui.ask.submitting || count < question.minSelect || count > question.maxSelect;
        }
      }
    };
    customInput.onkeydown = event => {
      if (event.key === 'Escape') {
        customInput.blur();
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        if (isMulti) submitMulti(question);
        else submitCustomSingle(question);
      }
    };
    if (customSend) {
      customSend.onclick = () => submitCustomSingle(question);
    }
  }

  const multiConfirm = container.querySelector('#ask-multi-confirm');
  if (multiConfirm) {
    multiConfirm.onclick = () => submitMulti(question);
  }
}
