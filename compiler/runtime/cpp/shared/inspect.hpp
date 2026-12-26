#pragma once

// What console.log writes of an array, an object, a Map or a Set, laid out as Node's util.inspect
// lays it out: on one line where it fits in 72 columns or so, and over several where it does not.

#include <cmath>
#include <memory>
#include <optional>
#include <string>
#include <tuple>
#include <type_traits>
#include <variant>
#include <vector>

#include "truthy.hpp"
#include "union.hpp"

namespace gs {

/** The names of an object's properties: what `Object.keys` lists, and what more `in` finds */
class AnyObject;

struct Members {
  std::vector<String> fields;
  std::vector<AnyObject> values;
  std::vector<String> methods;
  /** A field: an optional one of a plain object is not there when it holds nothing */
  template<typename T>
  void field(const char* name, const T& value, bool optional) {
    if (optional && isNothing(value)) return;
    fields.push_back(String(name));
    values.emplace_back(Members::held(value));
  }
  template<typename T>
  static auto held(const T& value) {
    // (AnyObject is complete by the time a program's types are compiled)
    using Held = std::conditional_t<std::is_void_v<T>, T, AnyObject>;
    return Held::of(value);
  }
};

/** The address of this tells one class of the program's from another */
template<typename C>
inline const char classId = 0;

class Inspector {
public:
  using Entries = std::vector<std::string>;

  /** A value inside another one, where a string is quoted */
  template<typename S = Unsaid, typename T>
  std::string value(const T& v, int depth) {
    if constexpr (S::own != Nothing::Unsaid) {
      if (isNothing(v)) return S::own == Nothing::Null ? "null" : "undefined";
    }
    if constexpr (std::is_same_v<T, bool>) return v ? "true" : "false";
    // an error of the program's own reads as other errors do
    else if constexpr (std::is_base_of_v<std::exception, T>) return std::string("[") + v.what() + "]";
    else if constexpr (std::is_arithmetic_v<T>) {
      double number = static_cast<double>(v);
      if (number == 0 && std::signbit(number)) return "-0";
      return String::from(number).toUtf8();
    }
    else if constexpr (std::is_same_v<T, String>) return quoted(v.toUtf8());
    else if constexpr (std::is_same_v<T, std::nullptr_t>) return "null";
    else if constexpr (std::is_same_v<T, std::monostate>) return "undefined";
    else if constexpr (requires { v.has_value(); *v; }) return v.has_value() ? value<S>(*v, depth) : "undefined";
    else if constexpr (std::is_pointer_v<T>) return v ? value(*v, depth) : "null";
    else if constexpr (union_detail::is_smart_pointer<T>) return v ? value(*v, depth) : "null";
    else if constexpr (requires { v.gs_inspect(*this, depth); }) return v.gs_inspect(*this, depth);
    else if constexpr (requires { v.toISOString(); }) return v.toISOString().toUtf8();
    else if constexpr (requires { v.valueless_by_exception(); }) {
      return std::visit([&](const auto& held) { return this->template value<S>(held, depth); }, v);
    }
    else if constexpr (requires { T::isRecord; }) return record<S>(v, depth);
    else if constexpr (requires { v.slots(); v.live(0); }) return table<S>(v, depth);
    else if constexpr (requires { v.get_or_default(0); v.length(); }) return list<S>(v, depth);
    else if constexpr (requires { std::tuple_size<T>::value; }) return tuple<S>(v, depth);
    else if constexpr (requires { v.str(); }) return v.str() + "n";
    else if constexpr (requires { v.get_source(); v.get_flags(); }) return "/" + v.get_source().toUtf8() + "/" + v.get_flags().toUtf8();
    else if constexpr (requires { &T::operator(); }) return "[Function (anonymous)]";
    else return "{}";
  }

  /** An object of the program's: its fields, after the name of its class if it has one */
  template<typename F>
  std::string object(const std::string& name, int depth, F&& fill) {
    if (depth > 2) return "[" + (name.empty() ? std::string("Object") : name) + "]";
    int before = current_;
    current_ = depth;
    Entries out;
    fill(out);
    std::string open = name.empty() ? "{" : name + " {";
    if (out.empty()) {
      current_ = before;
      return open + "}";
    }
    return join(out, open, "}", depth);
  }

  /** A field, with what is written when it holds nothing */
  template<typename S = Unsaid, typename T>
  void field(Entries& out, const char* name, const T& v, int depth, Nothing nothing = Nothing::Omit) {
    if (isNothing(v)) {
      // (an `unknown` says itself what it holds nothing as)
      if constexpr (requires { v.gs_typeof(); v.gs_inspect(*this, depth); }) {
        if (nothing != Nothing::Omit || v.isNull()) out.push_back(key(name) + ": " + v.gs_inspect(*this, depth));
        return;
      }
      // (a field that holds nothing was never given one, unless its type says it has to be there)
      if (nothing != Nothing::Omit) out.push_back(key(name) + ": " + (nothing == Nothing::Null ? "null" : "undefined"));
      return;
    }
    indent_ += 2;
    std::string shown;
    if constexpr (requires { &T::operator(); } && !requires { v.gs_inspect(*this, depth); }) shown = std::string("[Function: ") + name + "]";
    else shown = value<S>(v, depth + 1);
    indent_ -= 2;
    out.push_back(key(name) + ": " + shown);
  }

private:
  int indent_ = 0;
  int current_ = 0; // how deep the last object written was

  static size_t width(const std::string& text) {
    size_t n = 0;
    for (unsigned char c : text) n += (c & 0xC0) != 0x80;
    return n;
  }

  static std::string quoted(const std::string& text) {
    char quote = text.find('\'') == std::string::npos ? '\''
      : text.find('"') == std::string::npos ? '"'
      : text.find('`') == std::string::npos ? '`' : '\'';
    std::string out(1, quote);
    for (char c : text) {
      if (c == quote || c == '\\') { out += '\\'; out += c; }
      else if (c == '\n') out += "\\n";
      else if (c == '\t') out += "\\t";
      else if (c == '\r') out += "\\r";
      else out += c;
    }
    return out + quote;
  }

  static std::string key(const std::string& name) {
    bool plain = !name.empty() && !(name[0] >= '0' && name[0] <= '9');
    for (char c : name) plain = plain && (std::isalnum(static_cast<unsigned char>(c)) || c == '_');
    return plain ? name : quoted(name);
  }

  /** Is it a number or a bigint, whatever else its type allows? A list of nothing but those lines up on the right */
  template<typename T>
  static bool isNumber(const T& value) {
    if constexpr (std::is_arithmetic_v<T>) return !std::is_same_v<T, bool>;
    else if constexpr (std::is_same_v<T, BigInt>) return true;
    else if constexpr (requires { value.isTypeof("number"); }) return value.isTypeof("number") || value.isTypeof("bigint");
    else if constexpr (requires { value.has_value(); *value; }) return value.has_value() && isNumber(*value);
    else if constexpr (requires { value.valueless_by_exception(); value.index(); }) return std::visit([](const auto& held) { return isNumber(held); }, value);
    else return false;
  }

  template<typename S, typename A>
  std::string list(const A& array, int depth) {
    int length = static_cast<int>(array.length());
    // (nothing is written as it is, however far down)
    if (depth > 2 && length > 0) return "[Array]";
    // (and is no level of nesting to what holds it)
    if (length == 0) return "[]";
    current_ = depth;
    Entries out;
    bool numbers = true;
    for (int i = 0; i < length && i < 100; ++i) {
      auto element = array.get_or_default(i);
      numbers = numbers && isNumber(element);
      indent_ += 2;
      out.push_back(value<HeldBy<0, S>>(element, depth + 1));
      indent_ -= 2;
    }
    if (length > 100) out.push_back("... " + std::to_string(length - 100) + " more item" + (length > 101 ? "s" : ""));
    if (out.empty()) return "[]";
    size_t entries = out.size();
    if (entries > 6) out = grouped(out, length > 100, numbers);
    return join(out, "[", "]", depth, out.size() == entries);
  }

  template<typename S, typename T>
  std::string tuple(const T& items, int depth) {
    if (depth > 2) return "[Array]";
    current_ = depth;
    Entries out;
    [&]<std::size_t... I>(std::index_sequence<I...>) {
      ((indent_ += 2, out.push_back(value<HeldBy<I, S>>(std::get<I>(items), depth + 1)), indent_ -= 2), ...);
    }(std::make_index_sequence<std::tuple_size_v<T>>{});
    if (out.empty()) return "[]";
    return join(out, "[", "]", depth);
  }

  // a record is written as the object it is
  template<typename S, typename R>
  std::string record(const R& held, int depth) {
    return object("", depth, [&](Entries& out) {
      held.list([&](const auto& key, const auto& value) {
        using V = HeldBy<0, S>;
        this->template field<V>(out, String::from(key).toUtf8().c_str(), value, depth, V::own == Nothing::Null ? Nothing::Null : Nothing::Undefined);
      });
    });
  }

  // a Map's slots are pairs, a Set's are its values
  template<typename S, typename C>
  std::string table(const C& held, int depth) {
    using Slot = std::remove_cvref_t<decltype(held.slot(0))>;
    constexpr bool pairs = requires(Slot s) { s.first; s.second; };
    const std::string name = pairs ? "Map" : "Set";
    if (depth > 2) return "[" + name + "]";
    current_ = depth;
    Entries out;
    for (size_t i = 0; i < held.slots(); ++i) {
      if (!held.live(i)) continue;
      auto slot = held.slot(i);
      indent_ += 2;
      if constexpr (pairs) {
        std::string k = value<HeldBy<0, S>>(slot.first, depth + 1);
        out.push_back(k + " => " + value<HeldBy<1, S>>(slot.second, depth + 1));
      } else {
        out.push_back(value<HeldBy<0, S>>(slot, depth + 1));
      }
      indent_ -= 2;
    }
    std::string open = name + "(" + std::to_string(out.size()) + ") {";
    if (out.empty()) return open + "}";
    return join(out, open, "}", depth);
  }

  // Many short elements are set out in columns
  Entries grouped(const Entries& out, bool more, bool numbers) const {
    // (as groupArrayElements of Node's util.inspect has it)
    size_t count = out.size() - (more ? 1 : 0);
    size_t total = 0, longest = 0;
    std::vector<size_t> widths(count);
    for (size_t i = 0; i < count; ++i) {
      widths[i] = width(out[i]);
      longest = std::max(longest, widths[i]);
      total += widths[i] + 2;
    }
    size_t actual = longest + 2;
    if (!(actual * 3 + indent_ < 80 && (static_cast<double>(total) / actual > 5 || longest <= 6))) return out;
    double bias = std::sqrt(actual - static_cast<double>(total) / out.size());
    double biased = std::max(actual - 3 - bias, 1.0);
    int columns = static_cast<int>(std::min({
      std::round(std::sqrt(2.5 * biased * count) / biased),
      std::floor((80.0 - indent_) / actual),
      12.0, 15.0}));
    if (columns <= 1) return out;
    std::vector<size_t> column;
    for (int i = 0; i < columns; ++i) {
      size_t line = 0;
      for (size_t j = i; j < count; j += columns) line = std::max(line, widths[j]);
      column.push_back(line + 2);
    }
    Entries lines;
    for (size_t i = 0; i < count; i += columns) {
      size_t end = std::min(i + columns, count);
      std::string line;
      for (size_t j = i; j < end; ++j) {
        bool last = j + 1 == end;
        std::string cell = out[j] + (last ? "" : ", ");
        // numbers line up on the right, anything else on the left
        size_t wide = !last ? column[j - i] : numbers ? column[j - i] - 2 : 0;
        std::string pad(wide > width(cell) ? wide - width(cell) : 0, ' ');
        line += numbers ? pad + cell : cell + pad;
      }
      lines.push_back(line);
    }
    if (more) lines.push_back(out.back());
    return lines;
  }

  std::string join(const Entries& out, const std::string& open, const std::string& close, int depth,
                   bool mayBeOneLine = true) const {
    if (mayBeOneLine && current_ - depth < 3) {
      size_t length = out.size() + out.size() + indent_ + width(open) + 10;
      bool fits = true;
      std::string line;
      for (size_t i = 0; i < out.size(); ++i) {
        length += width(out[i]);
        fits = fits && length <= 80 && out[i].find('\n') == std::string::npos;
        line += (i > 0 ? ", " : "") + out[i];
      }
      if (fits) return open + " " + line + " " + close;
    }
    std::string gap = "\n" + std::string(indent_, ' ');
    std::string result = open;
    for (size_t i = 0; i < out.size(); ++i) result += (i > 0 ? "," : "") + gap + "  " + out[i];
    return result + gap + close;
  }
};

} // namespace gs
