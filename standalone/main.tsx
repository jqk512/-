import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CrosshairLab } from "../app/CrosshairLab";
import "../app/globals.css";

const nativeClipboard = navigator.clipboard?.writeText.bind(
  navigator.clipboard,
);

const legacyCopy = (text: string) => {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();

  if (!copied) {
    throw new Error("浏览器未允许复制，请手动选择准星代码。");
  }
};

const writeText = async (text: string) => {
  if (window.isSecureContext && nativeClipboard) {
    await nativeClipboard(text);
    return;
  }

  legacyCopy(text);
};

if (location.protocol === "file:" || !navigator.clipboard) {
  try {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
  } catch {
    // CrosshairLab also includes a textarea fallback for restricted browsers.
  }
}

const root = document.getElementById("root");

if (!root) {
  throw new Error("应用挂载节点不存在。");
}

createRoot(root).render(
  <StrictMode>
    <CrosshairLab />
  </StrictMode>,
);
