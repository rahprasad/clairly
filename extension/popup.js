document.querySelector("#openMonitor").addEventListener("click", async () => {
  const url = chrome.runtime.getURL("monitor.html");
  await chrome.windows.create({
    url,
    type: "popup",
    width: 420,
    height: 760,
    focused: true
  });
  window.close();
});
