import { mountApp } from "./app";

const root = document.getElementById("app");
if (root === null) {
  throw new Error("index.html is missing the #app element");
}
mountApp(root);
