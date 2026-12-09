import { apiRequest } from "../core/api.js";
import { escapeHtml, formatMoney, formatTimeOnly } from "../core/formatters.js";
import { go } from "../core/router.js";
import { state } from "../core/state.js";
import { toggleNotificationsDrawer } from "./notifications.js";
import { applyPendingActions, isActionPending, restoreFocus, showToast, withPendingAction } from "./ui-utils.js";

// =====================================================================
// AI ASSISTANT CHATBOT MODULE (FR-AI-001 -> FR-AI-005)
// =====================================================================
const sendAction = "ai-chat-send";

export function toggleAiDrawer(forceState) {
  const drawer = document.getElementById("aiChatDrawer");
  if (!drawer) return;
  const isCurrentlyOpen = !drawer.hidden;
  const shouldOpen =
    typeof forceState === "boolean" ? forceState : !isCurrentlyOpen;
  if (shouldOpen === isCurrentlyOpen) return;

  const opener = document.getElementById("aiFabBtn");
  drawer.hidden = !shouldOpen;
  drawer.style.display = shouldOpen ? "flex" : "none";
  drawer.classList.toggle("is-hidden", !shouldOpen);
  opener?.setAttribute("aria-expanded", String(shouldOpen));

  if (shouldOpen) {
    toggleNotificationsDrawer(false, { restore: false });
    if (!state.aiMessages || state.aiMessages.length === 0) {
      initAiChat();
    }
    applyPendingActions(drawer);
    document.getElementById("aiChatInput")?.focus();
  } else {
    restoreFocus(opener);
  }
}

export function closeAiDrawer() {
  toggleAiDrawer(false);
}

export function initAiChat() {
  state.aiMessages = [
    {
      role: "assistant",
      content: `Xin chào! 👋 Tôi là **Trợ lý AI Gia Đình Xanh**.\nTôi có thể giúp bạn:\n• Tư vấn lựa chọn dịch vụ dọn dẹp, nấu ăn, điện lạnh phù hợp.\n• Báo giá chi tiết theo giờ hoặc trọn gói.\n• Tìm đối tác thợ được đánh giá cao nhất.\n• Hướng dẫn đặt lịch và giải đáp chính sách bảo hành 10 triệu đồng.`,
      created_at: new Date().toISOString(),
    },
  ];
  renderAiMessages();
  renderAiPromptChips([
    "Dọn dẹp nhà 2 giờ giá bao nhiêu?",
    "Tìm thợ nấu ăn gia đình 5 sao",
    "Vệ sinh máy lạnh trọn gói",
    "Chính sách bảo hiểm & hủy đơn",
  ]);
}

export function renderAiMessages() {
  const body = document.getElementById("aiChatBody");
  if (!body) return;
  body.innerHTML = (state.aiMessages || [])
    .map((m) => {
      const isBot = m.role === "assistant";
      const formattedContent = m.content
        .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
        .replace(/\n/g, "<br>");

      let extraCardsHtml = "";
      if (m.recommended_services && m.recommended_services.length > 0) {
        extraCardsHtml = `
      <div style="margin-top:8px; display:flex; flex-direction:column; gap:6px;">
        <div style="font-size:11px; font-weight:700; color:var(--color-primary); text-transform:uppercase;">Gợi ý dịch vụ phù hợp:</div>
        ${m.recommended_services
          .map(
            (s) => `
          <div class="ai-service-card">
            <div>
              <div class="ai-service-title">${s.title}</div>
              <div class="ai-service-price">${formatMoney(s.price)}${s.pricing_type === "hourly" ? "/giờ" : "/lần"}</div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" style="padding:4px 10px; font-size:11px;" onclick="GDXApp.bookRecommendedService(${s.service_id})">
              Đặt ngay &rarr;
            </button>
          </div>
        `,
          )
          .join("")}
      </div>
    `;
      }

      return `
    <div class="ai-msg ${isBot ? "bot" : "user"}">
      <div>${formattedContent}</div>
      ${extraCardsHtml}
      <span class="ai-msg-time">${formatTimeOnly(m.created_at)}</span>
    </div>
  `;
    })
    .join("");
  body.scrollTop = body.scrollHeight;
}

export function renderAiPromptChips(chips) {
  const container = document.getElementById("aiQuickPrompts");
  if (!container) return;
  if (!chips || chips.length === 0) {
    container.style.display = "none";
    return;
  }
  const hadFocus = container.contains(document.activeElement);
  container.style.display = "flex";
  container.innerHTML = chips
    .map(
      (c) => `
  <button type="button" class="ai-prompt-chip" data-pending-action="${sendAction}" data-pending-label="">
    ${escapeHtml(c)}
  </button>
`,
    )
    .join("");
  container.querySelectorAll(".ai-prompt-chip").forEach((button, index) => {
    button.addEventListener("click", () => sendAiPromptChip(chips[index]));
  });
  applyPendingActions(container);
  if (hadFocus) document.getElementById("aiChatInput")?.focus({ preventScroll: true });
}

export function sendAiPromptChip(text) {
  if (isActionPending(sendAction)) return;
  const input = document.getElementById("aiChatInput");
  if (!input) return;
  if (!input.value.trim()) input.value = text;
  return submitAiMessage(text, input);
}

export function sendAiChatMessage() {
  const input = document.getElementById("aiChatInput");
  if (!input) return;
  return submitAiMessage(input.value, input);
}

async function submitAiMessage(text, input) {
  if (isActionPending(sendAction)) return;
  const message = text.trim();
  if (!message) return;
  const draft = input.value;

  const suggestions = await withPendingAction(sendAction, "Đang gửi câu hỏi…", async () => {
    const userId = state.activeUserId;
    const messages = state.aiMessages ??= [];
    const sentMessage = {
      role: "user",
      content: message,
      created_at: new Date().toISOString(),
    };
    messages.push(sentMessage);
    renderAiMessages();

    const body = document.getElementById("aiChatBody");
    const typingEl = document.createElement("div");
    typingEl.className = "ai-msg bot";
    typingEl.setAttribute("aria-hidden", "true");
    typingEl.innerHTML = `<em>Trợ lý AI đang suy nghĩ...</em>`;
    if (body) {
      body.appendChild(typingEl);
      body.scrollTop = body.scrollHeight;
    }

    const res = await apiRequest("/api/ai/chat", {
      method: "POST",
      body: JSON.stringify({
        conversation_id: state.aiConversationId,
        user_id: userId,
        message,
      }),
    });
    typingEl.remove();

    const isCurrentUser = state.activeUserId === userId;
    const isCurrentChat = state.aiMessages === messages;
    if (!isCurrentUser || !isCurrentChat || !res?.ok ||
        typeof res.reply !== "string" || res.conversation_id == null) {
      const index = messages.indexOf(sentMessage);
      if (index >= 0) messages.splice(index, 1);
      if (isCurrentChat) renderAiMessages();
      if (isCurrentUser && isCurrentChat) {
        const detail = res?.error || "Vui lòng thử lại sau.";
        showToast(`Không thể nhận phản hồi từ Trợ lý AI. ${detail}`, { error: true });
      }
      return;
    }

    if (input.value === draft && draft.trim() === message) input.value = "";
    state.aiConversationId = res.conversation_id;
    messages.push({
      role: "assistant",
      content: res.reply,
      recommended_services: res.recommended_services || [],
      recommended_providers: res.recommended_providers || [],
      created_at: new Date().toISOString(),
    });
    renderAiMessages();
    return res.suggestions;
  });
  if (Array.isArray(suggestions) && suggestions.length > 0) renderAiPromptChips(suggestions);
}

export function bookRecommendedService(serviceId) {
  toggleAiDrawer();
  go("1.2", { serviceId });
}

