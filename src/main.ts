import { version } from "../package.json";
import { showWelcome } from "./ui/welcome";
import "./ui/tokens.css";
import "./ui/welcome.css";

const root = document.querySelector("main");
if (!root) {
  throw new Error("Missing Sofaly application root");
}

showWelcome(root, version, import.meta.env.VITE_BUILD_MARK);
