//1. Elements
const stattotal = document.getElementById("stat-total")
const statopen = document.getElementById("stat-open")
const statwpa = document.getElementById("stat-wpa")
const statdevices = document.getElementById("stat-devices")


const state = {
    filters:{q: "", enc:"", since: "24hrs"},
    page: 1,
    sort:{key: "ssid", dir: "asc"},
    networks: [],
    feed: [],
    devices: [],
};
