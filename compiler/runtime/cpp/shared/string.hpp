#pragma once

/**
 * gs::String for both memory modes: one class, written once.
 *
 * The text is UTF-16, as in JavaScript, so every length and position agrees
 * with it. Only where the storage lives differs between the runtimes, so each
 * defines `gs::detail::StringBuffer` before including this file:
 *   - ownership: a std::u16string
 *   - gc: a buffer on the collector's heap (its destructors never run)
 *
 * A StringBuffer has: StringBuffer(), StringBuffer(std::u16string_view), copy and move,
 * view(), data() (ends in a NUL), size(), append(view), prepend(view), reserve(n).
 *
 * Text that comes in as `const char*` or `std::string` is UTF-8 and converted;
 * `toUtf8()` gives it back for the C library and the outside world.
 */

#include <charconv>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <iostream>
#include <optional>
#include <sstream>
#include <tuple>
#include <variant>
#include <string>
#include <string_view>
#include <type_traits>
#include "utf16.hpp"

namespace gs {

class BigInt;

template<typename T> class Array;
class RegExp;
class Error;

class String {
private:
  detail::StringBuffer impl_;

  template <typename Integer>
  static String integer(Integer value) {
    // (20 digits and a sign at most, all of them one UTF-16 unit each)
    char digits[24];
    const char* end = std::to_chars(digits, digits + sizeof(digits), value).ptr;
    char16_t text[24];
    const size_t length = static_cast<size_t>(end - digits);
    for (size_t i = 0; i < length; i++) text[i] = static_cast<char16_t>(digits[i]);
    return String(text, length);
  }

  /** The text of a number as JavaScript writes it: the shortest digits that read back the same */
  static String number(double value) {
    if (std::isnan(value)) return String("NaN");
    if (std::isinf(value)) return String(value < 0 ? "-Infinity" : "Infinity");
    if (value == 0) return String("0");
    // a whole number that a double holds exactly is written digit for digit
    if (std::fabs(value) <= 9007199254740992.0 && value == std::trunc(value)) {
      return integer(static_cast<long long>(value));
    }
    char scientific[40];
    auto result = std::to_chars(scientific, scientific + sizeof(scientific), value, std::chars_format::scientific);
    *result.ptr = 0;
    // d.ddddde+XX: the digits and the power of ten
    std::string digits;
    const char* p = scientific;
    bool negative = *p == '-';
    if (negative) p++;
    for (; *p && *p != 'e'; p++) if (*p != '.') digits += *p;
    int exponent = std::atoi(p + 1);
    int k = static_cast<int>(digits.size());
    int n = exponent + 1;  // the decimal point is after n digits
    std::string text = negative ? "-" : "";
    if (k <= n && n <= 21) {
      text += digits + std::string(n - k, '0');
    } else if (0 < n && n <= 21) {
      text += digits.substr(0, n) + "." + digits.substr(n);
    } else if (-6 < n && n <= 0) {
      text += "0." + std::string(-n, '0') + digits;
    } else {
      text += digits.substr(0, 1);
      if (k > 1) text += "." + digits.substr(1);
      text += std::string("e") + (n - 1 < 0 ? "-" : "+") + std::to_string(std::abs(n - 1));
    }
    return String(text);
  }

public:
  String() = default;
  String(const char* s) : impl_(std::u16string_view(utf::decode(s, std::char_traits<char>::length(s)))) {}
  String(const std::string& s) : impl_(std::u16string_view(utf::decode(s.data(), s.size()))) {}
  String(std::string_view sv) : impl_(std::u16string_view(utf::decode(sv.data(), sv.size()))) {}
  String(const char16_t* s) : impl_(std::u16string_view(s)) {}
  String(const char16_t* s, size_t length) : impl_(std::u16string_view(s, length)) {}
  String(const std::u16string& s) : impl_(std::u16string_view(s)) {}
  String(std::u16string_view sv) : impl_(sv) {}
  String(const String& other) = default;
  String(String&& other) noexcept = default;

  String& operator=(const String& other) = default;
  String& operator=(String&& other) noexcept = default;
  // (a template, as `text = {}` would be a null `const char*` otherwise, and not the empty string)
  template<typename S>
    requires (std::is_convertible_v<const S&, const char*> || std::is_same_v<S, std::string>)
  String& operator=(const S& s) { return *this = String(s); }

  // The text as the other runtimes and the outside world know it

  /** UTF-8, for the C library, files, the console and the network */
  std::string toUtf8() const { return utf::encode(impl_.data(), impl_.size()); }
  /** The UTF-16 code units */
  std::u16string_view view() const { return impl_.view(); }
  const char16_t* data16() const { return impl_.data(); }

  // Making a String of a value, as a template literal does

  static String from(const String& s) { return s; }
  static String from(const char* s) { return String(s); }
  static String from(const std::string& s) { return String(s); }
  static String from(double value) { return number(value); }
  static String from(int value) { return integer(value); }
  static String from(long value) { return integer(value); }
  static String from(long long value) { return integer(value); }
  static String from(unsigned long value) { return integer(value); }
  static String from(bool value) { return String(value ? "true" : "false"); }
  /** An object of the program's, which says itself what it reads as */
  template<typename P>
    requires (requires(const P& p) { p->gs_class_name(); } || requires(const P& p) { p->gs_text(); } ||
              // (a plain object held by reference)
              (requires(const P& p) { p->gs_json(); } && !requires(const P& p) { p.has_value(); }))
  static String from(const P& object) {
    if (!object) return String("null");
    // (one that may be of a class that extends this one, or implements it, answers itself)
    if constexpr (requires { object->gs_text(); }) return object->gs_text();
    else if constexpr (requires { object->toString(); }) return object->toString();
    else return String("[object Object]");
  }
  /** What an instance reads as, by the class it is known to be of: its toString(), if it has one */
  template<typename C>
  static String ofObject(const C* object) {
    if constexpr (requires(C& o) { o.toString(); }) return const_cast<C*>(object)->toString();
    else return String("[object Object]");
  }
  static String from(const std::optional<double>& opt) { return opt ? from(*opt) : String("undefined"); }
  static String from(const std::optional<int>& opt) { return opt ? from(*opt) : String("undefined"); }
  static String from(const std::optional<bool>& opt) { return opt ? from(*opt) : String("undefined"); }
  static String from(const std::optional<String>& opt) { return opt ? *opt : String("undefined"); }
  /** An array reads as its elements with commas between them */
  template<typename A>
    requires requires(const A& a) { a.length(); a.join(); }
  static String from(const A& array) { return array.join(); }
  /** A tuple is an array of its elements */
  template<typename... Ts>
  static String from(const std::tuple<Ts...>& tuple) { return fromElements(tuple, false); }
  /** One ending in a rest element: the elements gathered there follow the others, if there are any */
  template<typename... Ts>
  static String fromRest(const std::tuple<Ts...>& tuple) { return fromElements(tuple, true); }
  /** A union: whichever it holds */
  template<typename... Ts>
  static String from(const std::variant<Ts...>& value) {
    return std::visit([](const auto& held) -> String {
      using H = std::decay_t<decltype(held)>;
      if constexpr (std::is_same_v<H, std::nullptr_t>) return String("null");
      else if constexpr (std::is_same_v<H, std::monostate>) return String("undefined");
      else return from(held);
    }, value);
  }
  /** A value of the type `object` */
  template<typename O>
    requires requires(const O& o) { o.gs_text(); }
  static String from(const O& object) { return object.gs_text(); }
  /** A Map or a Set says which it is */
  template<typename C>
    requires requires { C::stringTag; }
  static String from(const C&) { return String(C::stringTag); }
  /** A plain object: the text it gives itself, if it has a toString */
  template<typename S>
    requires (std::is_class_v<S> && std::is_aggregate_v<S>)
  static String from(const S& object) {
    if constexpr (requires { object.toString(); }) return object.toString();
    else return String("[object Object]");
  }
private:
  template<typename T>
  static String fromElements(const T& tuple, bool rest) {
    String result;
    std::size_t at = 0;
    std::apply([&](const auto&... elements) {
      ([&] {
        const bool gathered = rest && at + 1 == sizeof...(elements);
        if constexpr (requires { elements.length(); }) {
          if (gathered && elements.length() == 0) return;
        }
        if (at++ > 0) result += String(",");
        appendElement(result, elements);
      }(), ...);
    }, tuple);
    return result;
  }

public:

  /** An element as join() writes it: nothing where there is nothing (null, undefined) */
  template<typename E>
  static void appendElement(String& result, const E& element) {
    if constexpr (std::is_same_v<E, std::nullptr_t> || std::is_same_v<E, std::monostate>) {
      return;
    } else if constexpr (requires { element.has_value(); *element; }) {
      if (element.has_value()) appendElement(result, *element);
    } else if constexpr (std::is_pointer_v<E> || requires { element.use_count(); }) {
      if (element) result += from(element);
    } else if constexpr (requires { element.valueless_by_exception(); }) {
      std::visit([&](const auto& held) { appendElement(result, held); }, element);
    } else if constexpr (requires { from(element); }) {
      result += from(element);
    } else if constexpr (requires { element.target_type(); }) {
      result += "[Function]";
    } else {
      std::ostringstream out;
      out << element;
      result += String(out.str());
    }
  }
  /** Anything else that may be empty, such as an object that was looked for */
  template<typename T>
  static String from(const std::optional<T>& opt) { return opt ? from(*opt) : String("undefined"); }
  // Error is defined later
  static String from(const Error& e);
  static String from(const BigInt& value);

  // Properties and characters

  int length() const { return static_cast<int>(impl_.size()); }

  void reserve(int capacity) { impl_.reserve(static_cast<size_t>(capacity)); }

  /** s.at(i): the character at i, counting from the end when i is negative */
  String at(int index) const {
    int n = length();
    int i = index < 0 ? n + index : index;
    return i >= 0 && i < n ? charAt(i) : String("");
  }

  /** at() for a destination that can hold "nothing" */
  std::optional<String> try_at(int index) const {
    int n = length();
    int i = index < 0 ? n + index : index;
    return i >= 0 && i < n ? std::optional<String>(charAt(i)) : std::nullopt;
  }

  /** s.codePointAt(i): the code point that starts at i (a surrogate pair is one) */
  double codePointAt(int index) const {
    int n = length();
    if (index < 0 || index >= n) return std::numeric_limits<double>::quiet_NaN();
    char16_t high = view()[index];
    if (high >= 0xD800 && high < 0xDC00 && index + 1 < n) {
      char16_t low = view()[index + 1];
      if (low >= 0xDC00 && low < 0xE000) return 0x10000 + ((high - 0xD800) << 10) + (low - 0xDC00);
    }
    return high;
  }

  String charAt(int index) const {
    if (index < 0 || index >= length()) return String();
    return String(view().substr(index, 1));
  }

  int charCodeAt(int index) const {
    if (index < 0 || index >= length()) return 0;  // NaN, as far as an int can say
    return static_cast<int>(view()[index]);
  }

  char16_t charCodeAt_char(int index) const { return view()[index]; }
  char16_t operator[](int index) const { return view()[index]; }

  // Concatenation

  String concat(const String& other) const { return *this + other; }

  template <typename... Rest>
  String concat(const String& first, const String& second, const Rest&... rest) const {
    return concat(first).concat(second, rest...);
  }

  String concat_number(double value) const { return *this + from(value); }
  String concat_number(int value) const { return *this + from(value); }
  static String concat(const char* prefix, int value) { return String(prefix) + from(value); }
  static String concat(const char* prefix, double value) { return String(prefix) + from(value); }

  String operator+(const String& other) const {
    String result(*this);
    result.impl_.append(other.view());
    return result;
  }

  // a temporary on the right is the one to grow
  String operator+(String&& other) const {
    other.impl_.prepend(view());
    return std::move(other);
  }

  friend String operator+(String&& left, const String& right) {
    left.impl_.append(right.view());
    return std::move(left);
  }

  friend String operator+(String&& left, String&& right) {
    left.impl_.append(right.view());
    return std::move(left);
  }

  String& operator+=(const String& other) {
    impl_.append(other.view());
    return *this;
  }

  // Comparison, by code unit as JavaScript does

  bool operator==(const String& other) const { return view() == other.view(); }
  bool operator!=(const String& other) const { return view() != other.view(); }
  bool operator<(const String& other) const { return view() < other.view(); }
  bool operator<=(const String& other) const { return view() <= other.view(); }
  bool operator>(const String& other) const { return view() > other.view(); }
  bool operator>=(const String& other) const { return view() >= other.view(); }

  // Searching

  int indexOf(const String& search, int from = 0) const {
    if (from < 0) from = 0;
    if (from > length()) from = length();
    auto at = view().find(search.view(), from);
    return at == std::u16string_view::npos ? -1 : static_cast<int>(at);
  }

  int lastIndexOf(const String& search) const {
    auto at = view().rfind(search.view());
    return at == std::u16string_view::npos ? -1 : static_cast<int>(at);
  }

  bool includes(const String& search) const { return view().find(search.view()) != std::u16string_view::npos; }

  bool startsWith(const String& search, int position = 0) const {
    auto mine = view();
    mine.remove_prefix(std::clamp<int>(position, 0, static_cast<int>(mine.size())));
    return mine.substr(0, search.view().size()) == search.view();
  }

  bool endsWith(const String& search, std::optional<int> end = std::nullopt) const {
    auto mine = view();
    if (end) mine = mine.substr(0, std::clamp<int>(*end, 0, static_cast<int>(mine.size())));
    auto theirs = search.view();
    return theirs.size() <= mine.size() && mine.substr(mine.size() - theirs.size()) == theirs;
  }

  // Taking parts

  String slice(int begin = 0, std::optional<int> end = std::nullopt) const {
    int len = length();
    int from = begin < 0 ? std::max(0, len + begin) : std::min(begin, len);
    int to = end.has_value() ? (*end < 0 ? std::max(0, len + *end) : std::min(*end, len)) : len;
    return from >= to ? String() : String(view().substr(from, to - from));
  }

  String substring(int begin, std::optional<int> end = std::nullopt) const {
    int len = length();
    int from = std::max(0, std::min(begin, len));
    int to = end.has_value() ? std::max(0, std::min(*end, len)) : len;
    if (from > to) std::swap(from, to);
    return String(view().substr(from, to - from));
  }

  String substr(int start, std::optional<int> count = std::nullopt) const {
    int len = length();
    int from = start < 0 ? std::max(0, len + start) : std::min(start, len);
    int n = count.has_value() ? std::max(0, std::min(*count, len - from)) : len - from;
    return String(view().substr(from, n));
  }

  // Changing case, trimming, padding, repeating

  String toLowerCase() const {
    std::u16string result(view());
    for (char16_t& c : result) c = utf::toLower(c);
    return String(result);
  }

  String toUpperCase() const {
    std::u16string result(view());
    for (char16_t& c : result) c = utf::toUpper(c);
    return String(result);
  }

  String trim() const {
    size_t start = 0;
    size_t end = view().size();
    while (start < end && utf::isSpace(view()[start])) start++;
    while (end > start && utf::isSpace(view()[end - 1])) end--;
    return String(view().substr(start, end - start));
  }

  String trimStart() const {
    size_t start = 0;
    while (start < view().size() && utf::isSpace(view()[start])) start++;
    return String(view().substr(start));
  }

  String trimEnd() const {
    size_t end = view().size();
    while (end > 0 && utf::isSpace(view()[end - 1])) end--;
    return String(view().substr(0, end));
  }

  /**
   * -1, 0 or 1, letters by the alphabet before their case (a < A < b). The alphabet is that of
   * the code units, so accented letters come after z, where a locale would put them by their base
   */
  int localeCompare(const String& other) const {
    auto a = view(), b = other.view();
    for (size_t i = 0; i < a.size() && i < b.size(); ++i) {
      char16_t x = utf::toLower(a[i]), y = utf::toLower(b[i]);
      if (x != y) return x < y ? -1 : 1;
    }
    if (a.size() != b.size()) return a.size() < b.size() ? -1 : 1;
    for (size_t i = 0; i < a.size(); ++i) {
      if (a[i] != b[i]) return utf::toLower(a[i]) == a[i] ? -1 : 1;
    }
    return 0;
  }

  String repeat(int count) const {
    if (count <= 0) return String();
    std::u16string result;
    result.reserve(view().size() * count);
    for (int i = 0; i < count; ++i) result += view();
    return String(result);
  }

  String padStart(int target, const String& pad = String(" ")) const {
    if (length() >= target || pad.view().empty()) return *this;
    std::u16string fill;
    while (static_cast<int>(fill.size()) < target - length()) fill += pad.view();
    fill.resize(target - length());
    return String(fill) + *this;
  }

  String padEnd(int target, const String& pad = String(" ")) const {
    if (length() >= target || pad.view().empty()) return *this;
    std::u16string result(view());
    while (static_cast<int>(result.size()) < target) result += pad.view();
    result.resize(target);
    return String(result);
  }

  // Replacing a string; a regular expression has its own overloads below

  String replace(const String& search, const String& replacement) const {
    auto at = view().find(search.view());
    if (at == std::u16string_view::npos) return *this;
    std::u16string result(view());
    result.replace(at, search.view().size(), replacement.view());
    return String(result);
  }

  String replaceAll(const String& search, const String& replacement) const {
    std::u16string result(view());
    size_t at = 0;
    while ((at = result.find(search.view(), at)) != std::u16string::npos) {
      result.replace(at, search.view().size(), replacement.view());
      at += replacement.view().size() + (search.view().empty() ? 1 : 0);
      if (at > result.size()) break;
    }
    return String(result);
  }

  // Needs Array: defined with the regular expressions, in shared/regexp.hpp
  Array<String> split(const String& separator) const;

  // Regular expressions, defined in shared/regexp.hpp once RegExp is complete
  Array<String> split(const RegExp& regexp) const;
  /** At most `limit` of the parts, where the limit is not negative */
  template <typename S>
  auto split(const S& separator, double limit) const;
  std::optional<Array<String>> match(const RegExp& regexp) const;
  Array<Array<String>> matchAll(const RegExp& regexp) const;
  int search(const RegExp& regexp) const;
  String replace(const RegExp& regexp, const String& replacement) const;
  String replaceAll(const RegExp& regexp, const String& replacement) const;
  // ... or with a function that makes the replacement from the match and its groups
  template <typename F, typename = std::enable_if_t<!std::is_convertible_v<F, String>>>
  String replace(const RegExp& regexp, F&& replacer) const;
  template <typename F, typename = std::enable_if_t<!std::is_convertible_v<F, String>>>
  String replaceAll(const RegExp& regexp, F&& replacer) const;

  // String.fromCharCode

  template <typename... Rest>
  static String fromCharCode(int first, int second, Rest... rest) {
    return fromCharCode(first) + fromCharCode(second, static_cast<int>(rest)...);
  }

  static String fromCharCode(int code) {
    char16_t unit = static_cast<char16_t>(code & 0xFFFF);
    return String(&unit, 1);
  }

  friend std::ostream& operator<<(std::ostream& os, const String& str) {
    return os << str.toUtf8();
  }
};

}  // namespace gs

namespace std {
  template<>
  struct hash<gs::String> {
    size_t operator()(const gs::String& s) const noexcept {
      return hash<u16string_view>()(s.view());
    }
  };
}
