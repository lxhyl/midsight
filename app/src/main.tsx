// One page, three views: the menu bar panel, the warning window and the
// main window. The URL says which.
import { render } from "preact";
import { Alert } from "./alert";
import { Panel } from "./panel";
import { MainWindow } from "./window";
import "./style.css";

const view = new URLSearchParams(location.search).get("view") ?? "main";
document.documentElement.dataset.view = view;
if (/Windows/.test(navigator.userAgent)) document.documentElement.dataset.os = "windows";
else if (/Mac OS X/.test(navigator.userAgent)) document.documentElement.dataset.os = "mac";

const root = document.getElementById("root")!;
render(view === "panel" ? <Panel /> : view === "alert" ? <Alert /> : <MainWindow />, root);
