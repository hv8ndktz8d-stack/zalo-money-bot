import "dotenv/config";
import fs from "fs";
import path from "path";
import http from "http";

const PORT = process.env.PORT || 3000;
http
  .createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("OK");
  })
  .listen(PORT, "0.0.0.0");

const TOKEN = process.env.ZALO_BOT_TOKEN;
const API_BASE = `https://bot-api.zaloplatforms.com/bot${TOKEN}`;
const DB_FILE = path.join(process.cwd(), "ledger.json");

function loadDb() {
  if (!fs.existsSync(DB_FILE)) return { chats: {} };
  return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
}

function saveDb(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), "utf8");
}

function formatMoney(n) {
  return `${Number(n).toLocaleString("en-US")} VNĐ`;
}

function formatDateVN(d = new Date()) {
  const vn = new Date(d.toLocaleString("en-US", { timeZone: "Asia/Ho_Chi_Minh" }));
  const dd = String(vn.getDate()).padStart(2, "0");
  const mm = String(vn.getMonth() + 1).padStart(2, "0");
  const yyyy = vn.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

// Hỗ trợ:
// +70000 Tiền góp
// -50000 Chi tieu / Cho muon
// +70.000 Tiền góp | 26/12/2026
// sodu
function parseCommand(rawText) {
  const text = rawText.trim();
  if (/^(sodu|số dư|balance)$/i.test(text)) return { type: "BALANCE" };

  const match = text.match(/^([+-])\s*([\d.,]+)\s*(.*)$/);
  if (!match) return null;

  const sign = match[1] === "+" ? 1 : -1;
  const amount = Number(match[2].replace(/[.,]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return null;

  let rest = (match[3] || "").trim();
  let dateStr = formatDateVN();

  const dateMatch = rest.match(/\|\s*(\d{1,2}\/\d{1,2}\/\d{4})\s*$/);
  if (dateMatch) {
    const [d, m, y] = dateMatch[1].split("/");
    dateStr = `${d.padStart(2, "0")}/${m.padStart(2, "0")}/${y}`;
    rest = rest.replace(dateMatch[0], "").trim();
  }

  const note = rest || (sign > 0 ? "Tiền góp" : "Chi tieu / Cho muon");
  return { type: "TX", sign, amount, note, dateStr };
}

function buildReceipt({ sign, amount, balance, note, dateStr, recipient }) {
  const isIn = sign > 0;
  const header = "🤖Bot Doku Zui gửi thông báo đến nhóm 📣 Quản Lí Dòng Tiền🎁 .";
  const boxTitle = isIn ? "🏦 ✨TIỀN VÀO TÀI KHOẢN 🟢" : "🏦 ✨TIỀN RA TÀI KHOẢN 🔴";
  const deltaLine = isIn
    ? `• ➕ Cộng     : + ${formatMoney(amount)}`
    : `• ➖ Trừ     : - ${formatMoney(amount)}`;

  return [
    header,
    "",
    boxTitle,
    "━━━━━━━━━━━━━",
    deltaLine,
    `• 💰 Số dư   : ${formatMoney(balance)}`,
    `• 🏷️ Ghi chú : ${note}`,
    `• 📅 Ngày GD : ${dateStr}`,
    "━━━━━━━━━━━━━",
    `👤 Người nhận : ${recipient}`,
    "",
    "✅ Giao dịch đã được ghi nhận .",
  ].join("\n");
}

async function sendMessage(chatId, text) {
  const res = await fetch(`${API_BASE}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  return res.json();
}

let offset = 0;

async function poll() {
  while (true) {
    try {
      const res = await fetch(`${API_BASE}/getUpdates?offset=${offset}&timeout=25`);
      const data = await res.json();
      const updates = data?.result || [];

      for (const upd of updates) {
        offset = upd.update_id + 1;
        const msg = upd?.message;
        const chatId = msg?.chat?.id;
        const text = msg?.text;
        const recipient = msg?.from?.display_name || msg?.from?.username || "Dy Duy";
        if (!chatId || !text) continue;

        const cmd = parseCommand(text);
        if (!cmd) continue;

        const db = loadDb();
        if (!db.chats[chatId]) db.chats[chatId] = { balance: 0, history: [] };

        if (cmd.type === "BALANCE") {
          await sendMessage(
            chatId,
            `💰 Số dư hiện tại : ${formatMoney(db.chats[chatId].balance)} (${formatDateVN()})`
          );
          continue;
        }

        const book = db.chats[chatId];
        book.balance += cmd.sign * cmd.amount;
        book.history.push({
          sign: cmd.sign,
          amount: cmd.amount,
          note: cmd.note,
          dateStr: cmd.dateStr,
          balanceAfter: book.balance,
          recipient,
          time: new Date().toISOString(),
        });
        saveDb(db);

        await sendMessage(
          chatId,
          buildReceipt({
            sign: cmd.sign,
            amount: cmd.amount,
            balance: book.balance,
            note: cmd.note,
            dateStr: cmd.dateStr,
            recipient,
          })
        );
      }
    } catch (err) {
      console.error("Poll error:", err.message);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

poll();
