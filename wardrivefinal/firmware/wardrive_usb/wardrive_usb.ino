#include <WiFi.h>

const char* DEVICE_ID = "esp32-01";
const uint32_t SCAN_INTERVAL_MS = 10000;

const char* encName(wifi_auth_mode_t a) {
  switch (a) {
    case WIFI_AUTH_OPEN: return "OPEN";
    case WIFI_AUTH_WEP: return "WEP";
    case WIFI_AUTH_WPA_PSK: return "WPA";
    case WIFI_AUTH_WPA2_PSK:
    case WIFI_AUTH_WPA_WPA2_PSK:
    case WIFI_AUTH_WPA2_ENTERPRISE: return "WPA2";
    case WIFI_AUTH_WPA3_PSK:
    case WIFI_AUTH_WPA2_WPA3_PSK: return "WPA3";
    default: return "OTHER";
  }
}

String jsonEscape(const String& s) {
  String o;
  for (size_t i = 0; i < s.length(); i++) {
    char c = s[i];
    if (c == '"' || c == '\\') { o += '\\'; o += c; }
    else if ((uint8_t)c < 0x20) { char b[7]; snprintf(b, sizeof b, "\\u%04x", (uint8_t)c); o += b; }
    else o += c;
  }
  return o;
}

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
}

void loop() {
  int n = WiFi.scanNetworks(false, true);
  for (int i = 0; i < n; i++) {
    Serial.printf("WD {\"t\":\"net\",\"dev\":\"%s\",\"bssid\":\"%s\",\"ssid\":\"%s\",\"enc\":\"%s\",\"ch\":%d,\"rssi\":%d}\n",
                  DEVICE_ID, WiFi.BSSIDstr(i).c_str(), jsonEscape(WiFi.SSID(i)).c_str(),
                  encName(WiFi.encryptionType(i)), WiFi.channel(i), WiFi.RSSI(i));
  }
  Serial.printf("WD {\"t\":\"status\",\"dev\":\"%s\",\"count\":%d,\"uptime\":%lu}\n",
                DEVICE_ID, n < 0 ? 0 : n, (unsigned long)(millis() / 1000));
  WiFi.scanDelete();
  delay(SCAN_INTERVAL_MS);
}
