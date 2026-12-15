// Minimal JSON parser/serializer for the polycube engine (no external deps).
#pragma once
#include <cstdint>
#include <cstdio>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include <utility>
#include <stdexcept>
#include <algorithm>

struct Json {
  enum Type { NUL, BOOL, INT, DOUBLE, STR, ARR, OBJ } type = NUL;
  bool b = false;
  long long i = 0;
  double d = 0;
  std::string s;
  std::vector<Json> arr;
  std::vector<std::pair<std::string, Json>> obj;

  Json() : type(NUL) {}
  static Json null() { return Json(); }
  static Json boolean(bool v) { Json j; j.type = BOOL; j.b = v; return j; }
  static Json integer(long long v) { Json j; j.type = INT; j.i = v; return j; }
  static Json number(double v) { Json j; j.type = DOUBLE; j.d = v; return j; }
  static Json string(const std::string& v) { Json j; j.type = STR; j.s = v; return j; }
  static Json array() { Json j; j.type = ARR; return j; }
  static Json object() { Json j; j.type = OBJ; return j; }

  bool isNull() const { return type == NUL; }
  bool isObject() const { return type == OBJ; }
  bool isArray() const { return type == ARR; }
  bool isString() const { return type == STR; }
  bool isNumber() const { return type == INT || type == DOUBLE; }
  bool isInteger() const {
    if (type == INT) return true;
    if (type == DOUBLE) return std::isfinite(d) && std::floor(d) == d && std::fabs(d) < 9.0e15;
    return false;
  }
  double toDouble() const { return type == INT ? (double)i : d; }
  long long toInt() const {
    if (type == INT) return i;
    if (type == DOUBLE) return (long long)d;
    return 0;
  }

  const Json* find(const std::string& key) const {
    if (type != OBJ) return nullptr;
    for (auto& kv : obj) if (kv.first == key) return &kv.second;
    return nullptr;
  }
  Json* findMut(const std::string& key) {
    if (type != OBJ) return nullptr;
    for (auto& kv : obj) if (kv.first == key) return &kv.second;
    return nullptr;
  }
  bool has(const std::string& key) const { return find(key) != nullptr; }
  void set(const std::string& key, Json v) {
    if (type != OBJ) { type = OBJ; obj.clear(); }
    for (auto& kv : obj) if (kv.first == key) { kv.second = std::move(v); return; }
    obj.emplace_back(key, std::move(v));
  }
  void push(Json v) {
    if (type != ARR) { type = ARR; arr.clear(); }
    arr.push_back(std::move(v));
  }
  const Json* at(size_t idx) const {
    if (type != ARR || idx >= arr.size()) return nullptr;
    return &arr[idx];
  }
  size_t size() const { return type == ARR ? arr.size() : (type == OBJ ? obj.size() : 0); }
};

class JsonParser {
 public:
  explicit JsonParser(const std::string& text) : s_(text) {}
  bool parse(Json& out, std::string& err) {
    pos_ = 0;
    skipWs();
    if (!parseValue(out, 0)) { err = err_; return false; }
    skipWs();
    if (pos_ != s_.size()) { err = "JSON 末尾存在多余内容"; return false; }
    return true;
  }
 private:
  const std::string& s_;
  size_t pos_ = 0;
  std::string err_;

  void skipWs() {
    while (pos_ < s_.size()) {
      char c = s_[pos_];
      if (c == ' ' || c == '\t' || c == '\n' || c == '\r') pos_++;
      else break;
    }
  }
  bool fail(const std::string& m) { if (err_.empty()) err_ = m; return false; }
  bool parseValue(Json& out, int depth) {
    if (depth > 128) return fail("JSON 嵌套过深");
    skipWs();
    if (pos_ >= s_.size()) return fail("JSON 意外结束");
    char c = s_[pos_];
    if (c == '{') return parseObject(out, depth);
    if (c == '[') return parseArray(out, depth);
    if (c == '"') { std::string v; if (!parseString(v)) return false; out = Json::string(v); return true; }
    if (c == 't') { if (s_.compare(pos_, 4, "true") == 0) { pos_ += 4; out = Json::boolean(true); return true; } return fail("非法字面量"); }
    if (c == 'f') { if (s_.compare(pos_, 5, "false") == 0) { pos_ += 5; out = Json::boolean(false); return true; } return fail("非法字面量"); }
    if (c == 'n') { if (s_.compare(pos_, 4, "null") == 0) { pos_ += 4; out = Json::null(); return true; } return fail("非法字面量"); }
    if (c == '-' || (c >= '0' && c <= '9')) return parseNumber(out);
    return fail(std::string("JSON 非法字符 '") + c + "'");
  }
  bool parseNumber(Json& out) {
    size_t start = pos_;
    bool isInt = true;
    if (s_[pos_] == '-') pos_++;
    if (pos_ >= s_.size()) return fail("数字格式错误");
    if (s_[pos_] == '0') pos_++;
    else if (s_[pos_] >= '1' && s_[pos_] <= '9') { while (pos_ < s_.size() && s_[pos_] >= '0' && s_[pos_] <= '9') pos_++; }
    else return fail("数字格式错误");
    if (pos_ < s_.size() && s_[pos_] == '.') { isInt = false; pos_++; if (pos_ >= s_.size() || s_[pos_] < '0' || s_[pos_] > '9') return fail("数字格式错误"); while (pos_ < s_.size() && s_[pos_] >= '0' && s_[pos_] <= '9') pos_++; }
    if (pos_ < s_.size() && (s_[pos_] == 'e' || s_[pos_] == 'E')) {
      isInt = false; pos_++;
      if (pos_ < s_.size() && (s_[pos_] == '+' || s_[pos_] == '-')) pos_++;
      if (pos_ >= s_.size() || s_[pos_] < '0' || s_[pos_] > '9') return fail("数字格式错误");
      while (pos_ < s_.size() && s_[pos_] >= '0' && s_[pos_] <= '9') pos_++;
    }
    std::string tok = s_.substr(start, pos_ - start);
    if (isInt) {
      errno = 0;
      char* endp = nullptr;
      long long v = std::strtoll(tok.c_str(), &endp, 10);
      if (errno == 0 && endp && *endp == '\0') { out = Json::integer(v); return true; }
    }
    errno = 0;
    char* endp = nullptr;
    double dv = std::strtod(tok.c_str(), &endp);
    if (!endp || *endp != '\0') return fail("数字格式错误");
    out = Json::number(dv);
    return true;
  }
  static void appendUtf8(std::string& out, unsigned cp) {
    if (cp <= 0x7F) out.push_back((char)cp);
    else if (cp <= 0x7FF) { out.push_back((char)(0xC0 | (cp >> 6))); out.push_back((char)(0x80 | (cp & 0x3F))); }
    else if (cp <= 0xFFFF) { out.push_back((char)(0xE0 | (cp >> 12))); out.push_back((char)(0x80 | ((cp >> 6) & 0x3F))); out.push_back((char)(0x80 | (cp & 0x3F))); }
    else { out.push_back((char)(0xF0 | (cp >> 18))); out.push_back((char)(0x80 | ((cp >> 12) & 0x3F))); out.push_back((char)(0x80 | ((cp >> 6) & 0x3F))); out.push_back((char)(0x80 | (cp & 0x3F))); }
  }
  bool parseHex4(unsigned& v) {
    if (pos_ + 4 > s_.size()) return fail("\\u 转义不完整");
    v = 0;
    for (int k = 0; k < 4; k++) {
      char c = s_[pos_++];
      v <<= 4;
      if (c >= '0' && c <= '9') v |= (unsigned)(c - '0');
      else if (c >= 'a' && c <= 'f') v |= (unsigned)(c - 'a' + 10);
      else if (c >= 'A' && c <= 'F') v |= (unsigned)(c - 'A' + 10);
      else return fail("\\u 转义非法");
    }
    return true;
  }
  bool parseString(std::string& out) {
    if (s_[pos_] != '"') return fail("字符串缺少引号");
    pos_++;
    out.clear();
    while (true) {
      if (pos_ >= s_.size()) return fail("字符串未闭合");
      unsigned char c = (unsigned char)s_[pos_++];
      if (c == '"') return true;
      if (c == '\\') {
        if (pos_ >= s_.size()) return fail("字符串转义不完整");
        char e = s_[pos_++];
        switch (e) {
          case '"': out.push_back('"'); break;
          case '\\': out.push_back('\\'); break;
          case '/': out.push_back('/'); break;
          case 'b': out.push_back('\b'); break;
          case 'f': out.push_back('\f'); break;
          case 'n': out.push_back('\n'); break;
          case 'r': out.push_back('\r'); break;
          case 't': out.push_back('\t'); break;
          case 'u': {
            unsigned cp;
            if (!parseHex4(cp)) return false;
            if (cp >= 0xD800 && cp <= 0xDBFF) {
              if (pos_ + 2 <= s_.size() && s_[pos_] == '\\' && s_[pos_ + 1] == 'u') {
                pos_ += 2;
                unsigned lo;
                if (!parseHex4(lo)) return false;
                if (lo >= 0xDC00 && lo <= 0xDFFF) cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                else { appendUtf8(out, cp); cp = lo; }
              }
            }
            appendUtf8(out, cp);
            break;
          }
          default: return fail("非法转义");
        }
      } else if (c < 0x20) {
        return fail("字符串含未转义控制字符");
      } else {
        out.push_back((char)c);
      }
    }
  }
  bool parseArray(Json& out, int depth) {
    out = Json::array();
    pos_++;
    skipWs();
    if (pos_ < s_.size() && s_[pos_] == ']') { pos_++; return true; }
    while (true) {
      Json v;
      skipWs();
      if (!parseValue(v, depth + 1)) return false;
      out.push(std::move(v));
      skipWs();
      if (pos_ >= s_.size()) return fail("数组未闭合");
      if (s_[pos_] == ',') { pos_++; continue; }
      if (s_[pos_] == ']') { pos_++; return true; }
      return fail("数组分隔符错误");
    }
  }
  bool parseObject(Json& out, int depth) {
    out = Json::object();
    pos_++;
    skipWs();
    if (pos_ < s_.size() && s_[pos_] == '}') { pos_++; return true; }
    while (true) {
      skipWs();
      if (pos_ >= s_.size() || s_[pos_] != '"') return fail("对象键必须为字符串");
      std::string key;
      if (!parseString(key)) return false;
      skipWs();
      if (pos_ >= s_.size() || s_[pos_] != ':') return fail("对象缺少冒号");
      pos_++;
      Json v;
      skipWs();
      if (!parseValue(v, depth + 1)) return false;
      out.set(key, std::move(v));
      skipWs();
      if (pos_ >= s_.size()) return fail("对象未闭合");
      if (s_[pos_] == ',') { pos_++; continue; }
      if (s_[pos_] == '}') { pos_++; return true; }
      return fail("对象分隔符错误");
    }
  }
};

inline void jsonEscapeInto(std::string& out, const std::string& s) {
  out.push_back('"');
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", (unsigned)c);
          out += buf;
        } else out.push_back((char)c);
    }
  }
  out.push_back('"');
}

// Round to 4 decimals and print with at least one decimal digit (e.g. 100.0, 91.6667, 96.8).
inline std::string fmtPct(double v) {
  if (!std::isfinite(v)) v = 0;
  char buf[64];
  std::snprintf(buf, sizeof(buf), "%.4f", v);
  std::string s(buf);
  if (s.find('.') != std::string::npos) {
    while (s.size() > 1 && s.back() == '0') s.pop_back();
    if (!s.empty() && s.back() == '.') s.push_back('0');
  } else {
    s += ".0";
  }
  if (s == "-0.0") s = "0.0";
  return s;
}

inline void jsonDumpInto(std::string& out, const Json& j) {
  switch (j.type) {
    case Json::NUL: out += "null"; break;
    case Json::BOOL: out += (j.b ? "true" : "false"); break;
    case Json::INT: out += std::to_string(j.i); break;
    case Json::DOUBLE: out += fmtPct(j.d); break;
    case Json::STR: jsonEscapeInto(out, j.s); break;
    case Json::ARR: {
      out.push_back('[');
      for (size_t k = 0; k < j.arr.size(); k++) {
        if (k) out.push_back(',');
        jsonDumpInto(out, j.arr[k]);
      }
      out.push_back(']');
      break;
    }
    case Json::OBJ: {
      out.push_back('{');
      for (size_t k = 0; k < j.obj.size(); k++) {
        if (k) out.push_back(',');
        jsonEscapeInto(out, j.obj[k].first);
        out.push_back(':');
        jsonDumpInto(out, j.obj[k].second);
      }
      out.push_back('}');
      break;
    }
  }
}

inline std::string jsonDump(const Json& j) {
  std::string out;
  out.reserve(256);
  jsonDumpInto(out, j);
  return out;
}
