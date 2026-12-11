import { apiRequest } from "../core/api.js";
import { formatMoney } from "../core/formatters.js";
import { state } from "../core/state.js";
import { applyPendingActions, applyUserModeCleanups, closeTopLayer, isActionPending, isCurrentForm, restoreFocus, setAccessibleError, showRequestError, showToast, withPendingAction } from "./ui-utils.js";

export const MODAL_RENDERERS = {};
export function registerModalRenderers(map) {
  Object.assign(MODAL_RENDERERS, map);
}

// TICKET MESSAGES & INTERNAL NOTES (FR-TKT-005)
// =====================================================================
export async function sendTicketReply(ticketId, form) {
  const key = `ticket-reply:${state.activeUserId}:${ticketId}`;
  const session = state.authSessionVersion;
  const token = state.authToken;
  if (isActionPending(key) || !isCurrentForm(form)) return;
  const content = form.reply_content.value.trim();
  const feedback = form.querySelector("[data-validation-error]");
  if (!content) {
    if (feedback) {
      setAccessibleError(feedback, "Vui lòng nhập nội dung phản hồi.", form.reply_content);
      form.reply_content.focus();
    }
    return;
  }
  const isInternal = form.is_internal ? form.is_internal.checked : false;

  return withPendingAction(key, "Đang gửi phản hồi…", async () => {
    setAccessibleError(feedback, "");
    const role = state.userRole;
    const res = await apiRequest(`/api/tickets/${encodeURIComponent(ticketId)}/messages`, {
      method: "POST",
      body: JSON.stringify({
        content,
        visibility: isInternal ? "internal" : "public",
      }),
    });
    if (session !== state.authSessionVersion || token !== state.authToken || !isCurrentForm(form)) return;
    if (!res?.ok || !res.message) {
      showRequestError(feedback, res?.error || "Lỗi khi gửi phản hồi");
      return;
    }

    if (!Array.isArray(window.GDX_DB.ticket_messages))
      window.GDX_DB.ticket_messages = [];
    window.GDX_DB.ticket_messages.push(res.message);
    form.reply_content.value = "";
    showToast(
      isInternal
        ? "Đã lưu ghi chú nội bộ thành công"
        : "Đã gửi phản hồi tới người dùng",
    );
    if (form.isConnected && form.closest("dialog")?.open) {
      openModal(role === "admin" ? "3.9" : "1.11", { ticketId });
    }
  });
}


// =====================================================================
// 15 MODALS & DRAWERS (1.7 – 1.11, 2.6 – 2.9, 3.5 – 3.9, SUPABASE_STATUS, CATALOG)
// =====================================================================
let activationClick;
let modalSession;
let closingModal;

function wrapModalTab(dialog, event) {
  if (event.key !== "Tab" || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;

  // The native dialog owns focus navigation between the two boundaries.
  const tabStops = Array.from(dialog.querySelectorAll(
    "a[href], button, input, select, textarea, summary, [tabindex]",
  )).filter((element) => (
    element.tabIndex >= 0 &&
    !element.matches(":disabled") &&
    !element.closest("[inert]") &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility === "visible"
  ));
  const first = tabStops[0];
  const last = tabStops.at(-1);
  const edge = event.shiftKey ? first : last;
  const active = document.activeElement;
  const direction = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  if (edge && active !== edge && active !== dialog && dialog.contains(active) &&
    !(edge.compareDocumentPosition(active) & direction)) return;

  event.preventDefault();
  (event.shiftKey ? last : first)?.focus();
}

async function restoreModalFocus(dialog) {
  const session = modalSession;
  if (dialog.open || !session || session.restoring) return;
  state.activeModal = null;
  if (restoreFocus(session.opener)) {
    modalSession = null;
    return;
  }

  // An overlay transition can keep the background inert after close().
  session.restoring = true;
  const animations = dialog.getAnimations?.() || [];
  await Promise.allSettled(animations.map((animation) => animation.finished));
  if (dialog.open || modalSession !== session) return;
  modalSession = null;
  if (document.activeElement === document.body || dialog.contains(document.activeElement)) {
    restoreFocus(session.opener);
  }
}

export function initModal(dialog) {
  // A click can activate a button without focusing it in some browsers.
  document.addEventListener("click", (event) => {
    activationClick = event;
  }, { capture: true });

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeModal();
  });
  dialog.addEventListener("keydown", (event) => wrapModalTab(dialog, event));
  dialog.addEventListener("close", () => restoreModalFocus(dialog));

  let pressedBackdrop = false;
  const isBackdrop = (event) => {
    if (event.target !== dialog) return false;
    const { left, top, right, bottom } = dialog.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right ||
      event.clientY < top || event.clientY >= bottom;
  };
  dialog.addEventListener("pointerdown", (event) => {
    pressedBackdrop = event.button === 0 && isBackdrop(event);
  });
  dialog.addEventListener("pointercancel", () => {
    pressedBackdrop = false;
  });
  dialog.addEventListener("click", (event) => {
    const dismiss = pressedBackdrop && isBackdrop(event);
    pressedBackdrop = false;
    if (dismiss) closeModal();
  });
}

export function openModal(modalId, params = {}) {
  const dialog = document.getElementById("appModal");
  const content = document.getElementById("modalInnerContent");
  if (!dialog || !content) return;

  if (closingModal) {
    closingModal.abort();
    closingModal = null;
    dialog.removeAttribute("data-closing");
  }
  if (!dialog.open) {
    const trigger = activationClick?.eventPhase && activationClick.target instanceof Element
      ? activationClick.target.closest('button, a[href], [role="button"]')
      : null;
    const opener = trigger || document.activeElement;
    modalSession = { opener: opener === document.body ? null : opener };
  }

  dialog.className = "modal-dialog";
  dialog.dataset.modalId = modalId;
  if (
    modalId === "1.7" ||
    modalId === "1.11" ||
    modalId === "2.9" ||
    modalId === "3.5"
  ) {
    dialog.classList.add("is-drawer");
  }

  const modalRenderer = MODAL_RENDERERS[modalId];
  if (typeof modalRenderer === "function") {
    modalRenderer(content, params);
  } else if (modalId === "SUPABASE_STATUS") {
    renderModal_SupabaseStatus(content);
  } else if (modalId === "CATALOG") {
    renderModal_Catalog(content);
  } else {
    content.innerHTML = `<div class="modal-body"><p>Hộp thoại ${modalId}</p></div>`;
  }

  applyUserModeCleanups(content, modalId);
  applyPendingActions(content);
  const title = content.querySelector(".modal-title, .v3-prov-name, h1, h2");
  const initialFocus = content.querySelector("[autofocus]") || title;
  if (title) {
    title.id ||= "appModalTitle";
    title.tabIndex = -1;
    dialog.setAttribute("aria-labelledby", title.id);
  } else {
    dialog.removeAttribute("aria-labelledby");
  }
  state.activeModal = modalId;
  dialog.scrollTop = 0;
  if (!dialog.open) {
    initialFocus?.setAttribute("autofocus", "");
    dialog.showModal();
  } else {
    (initialFocus || dialog).focus({ preventScroll: true });
  }
}

export async function closeModal() {
  const dialog = document.getElementById("appModal");
  if (!dialog?.open || closingModal) return;

  const request = new AbortController();
  closingModal = request;
  try {
    await closeTopLayer(dialog, request.signal);
    if (!request.signal.aborted) void restoreModalFocus(dialog);
  } finally {
    if (closingModal === request) closingModal = null;
  }
}


// SUPABASE_STATUS Modal (Dev Mode)
export function renderModal_SupabaseStatus(el) {
  const b = state.backend;
  el.innerHTML = `
  <div class="modal-header">
    <div>
      <div class="modal-title">Trạng thái kết nối Backend &amp; Supabase (.env.local)</div>
      <div class="field-hint">Kiểm tra cấu hình SUPABASE_URL và SUPABASE_ANON_KEY</div>
    </div>
    <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.closeModal()" aria-label="Đóng trạng thái kết nối">✕</button>
  </div>
  <div class="modal-body form-stack">
    <div class="panel-subtle form-stack" style="gap:8px;">
      <div class="slip-row">
        <span>Chế độ dữ liệu hiện tại</span>
        <span class="slip-dots"></span>
        <span class="badge ${b.mode === "supabase" ? "badge-positive" : "badge-info"}">${b.mode === "supabase" ? "Supabase PostgreSQL Live" : "Local JSON Store (Fallback)"}</span>
      </div>
      <div class="slip-row">
        <span>Trạng thái cấu hình .env.local</span>
        <span class="slip-dots"></span>
        <strong>${b.supabaseConfigured ? "Đã cấu hình đầy đủ" : "Chưa điền khóa API"}</strong>
      </div>
      <div class="field-hint">${b.message}</div>
    </div>
  </div>
  <div class="modal-footer">
    <button type="button" class="btn btn-primary" onclick="GDXApp.closeModal()">Đã hiểu</button>
  </div>
`;
}

// CATALOG Pricing Modal
export function renderModal_Catalog(el) {
  const svcs = window.GDX_DB.services.filter((s) => s.is_active);
  el.innerHTML = `
  <div class="modal-header">
    <div>
      <div class="modal-title">Biểu giá niêm yết Dịch vụ Gia Đình Xanh</div>
      <div class="field-hint">Đơn giá minh bạch từ bảng services</div>
    </div>
    <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.closeModal()" aria-label="Đóng biểu giá dịch vụ">✕</button>
  </div>
  <div class="modal-body">
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Gói dịch vụ</th>
            <th>Hình thức</th>
            <th class="num">Thời lượng</th>
            <th class="num">Đơn giá</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${svcs
            .map(
              (s) => `
            <tr>
              <td><strong>${s.title}</strong></td>
              <td>${s.pricing_type === "hourly" ? "Theo giờ" : "Trọn gói"}</td>
              <td class="num">~${s.estimated_duration} phút</td>
              <td class="num"><strong style="color:var(--accent);">${formatMoney(s.price)}</strong></td>
              <td>
                <button type="button" class="btn btn-primary btn-sm" onclick="GDXApp.closeModal(); GDXApp.go('1.2', {serviceId: ${s.service_id}})">
                  Đặt lịch
                </button>
              </td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>
  </div>
`;
}

