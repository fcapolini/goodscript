#pragma once

#include <concepts>
#include "truthy.hpp"

// String comes from the runtime of the memory mode
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <string>
#include <limits>
#include <sstream>
#include <iomanip>

namespace gs {

/**
 * Number - Number-related utilities
 * Provides TypeScript-compatible Number API
 */
class Number {
public:
  // Constants
  static constexpr double MAX_VALUE = std::numeric_limits<double>::max();
  static constexpr double MIN_VALUE = std::numeric_limits<double>::min();
  static constexpr double POSITIVE_INFINITY = std::numeric_limits<double>::infinity();
  static constexpr double NEGATIVE_INFINITY = -std::numeric_limits<double>::infinity();
  static constexpr double MAX_SAFE_INTEGER = 9007199254740991.0;
  static constexpr double MIN_SAFE_INTEGER = -9007199254740991.0;
  static constexpr double EPSILON = std::numeric_limits<double>::epsilon();
  static constexpr double NaN = std::numeric_limits<double>::quiet_NaN();

  // Type checking
  static bool isNaN(double value) {
    return std::isnan(value);
  }

  static bool isFinite(double value) {
    return std::isfinite(value);
  }

  static bool isInteger(double value) {
    return std::isfinite(value) && std::floor(value) == value;
  }

  static bool isSafeInteger(double value) {
    constexpr double MAX_SAFE_INTEGER = 9007199254740991.0; // 2^53 - 1
    return isInteger(value) && std::abs(value) <= MAX_SAFE_INTEGER;
  }

  // Number.parseFloat and Number.parseInt are the global functions (defined below)
  static double parseFloat(const gs::String& text);
  static double parseInt(const gs::String& text, int radix = 0);

  // Instance-like methods (for codegen)
  static gs::String toString(double value) {
    return gs::String::from(value);
  }
  
  template <std::integral Integer>
  static gs::String toString(Integer value) {
    return gs::String::from(value);
  }
  
  /** (255).toString(16): the digits of a whole number in another base */
  static gs::String toString(double value, int radix) {
    if (radix == 10 || !std::isfinite(value) || value != std::floor(value)) return toString(value);
    bool negative = value < 0;
    double rest = std::fabs(value);
    std::string digits;
    if (rest == 0) digits = "0";
    while (rest > 0) {
      int digit = static_cast<int>(std::fmod(rest, radix));
      digits.insert(digits.begin(), static_cast<char>(digit < 10 ? '0' + digit : 'a' + digit - 10));
      rest = std::floor(rest / radix);
    }
    return gs::String(negative ? "-" + digits : digits);
  }

  /** As en-US writes it: thousands apart, three places at most (the argument is 'en-US') */
  static gs::String toLocaleString(double value, const gs::String& = gs::String("en-US")) {
    if (std::isnan(value)) return gs::String("NaN");
    std::string sign = std::signbit(value) ? "-" : "";
    double size = std::fabs(value);
    if (std::isinf(size)) return gs::String(sign + "\xE2\x88\x9E");
    // the fewest digits that read back as the number: these are what is rounded
    char text[64];
    for (int places = 0; places < 17; places++) {
      std::snprintf(text, sizeof text, "%.*e", places, size);
      if (std::strtod(text, nullptr) == size) break;
    }
    std::string written(text);
    size_t e = written.find('e');
    std::string digits = written.substr(0, e);
    if (digits.size() > 1) digits.erase(1, 1);
    int point = std::atoi(written.c_str() + e + 1) + 1;  // digits before the decimal point
    if (point < 1) {
      digits.insert(0, static_cast<size_t>(1 - point), '0');
      point = 1;
    }
    size_t kept = static_cast<size_t>(point) + 3;
    if (digits.size() > kept) {
      bool up = digits[kept] >= '5';
      digits.resize(kept);
      for (size_t i = kept; up && i > 0; i--) {
        up = digits[i - 1] == '9';
        digits[i - 1] = up ? '0' : static_cast<char>(digits[i - 1] + 1);
      }
      if (up) {
        digits.insert(0, 1, '1');
        point++;
      }
    }
    if (digits.size() < static_cast<size_t>(point)) digits.append(point - digits.size(), '0');
    std::string fraction = digits.substr(point);
    while (!fraction.empty() && fraction.back() == '0') fraction.pop_back();
    std::string whole = digits.substr(0, point);
    for (int at = point - 3; at > 0; at -= 3) whole.insert(at, 1, ',');
    return gs::String(sign + whole + (fraction.empty() ? "" : "." + fraction));
  }

  static gs::String toFixed(double value, int digits = 0) {
    std::ostringstream out;
    out << std::fixed << std::setprecision(digits) << value;
    return gs::String(out.str());
  }
  
  /** e-04 is e-4 in JavaScript */
  static std::string shortExponent(std::string text) {
    size_t e = text.find('e');
    while (e != std::string::npos && e + 3 < text.size() && text[e + 2] == '0') text.erase(e + 2, 1);
    return text;
  }

  static gs::String toExponential(double value, int digits = 0) {
    std::ostringstream out;
    out << std::scientific << std::setprecision(digits) << value;
    return gs::String(shortExponent(out.str()));
  }
  
  static gs::String toPrecision(double value, int precision) {
    std::ostringstream out;
    out << std::setprecision(precision) << value;
    return gs::String(shortExponent(out.str()));
  }
};

/** Number(text) and +text: the whole text read as a number, NaN when it is not one */
inline double toNumber(const gs::String& text) {
  std::string s = text.toUtf8();
  size_t begin = s.find_first_not_of(" \t\n\r");
  if (begin == std::string::npos) return 0;
  size_t end = s.find_last_not_of(" \t\n\r");
  s = s.substr(begin, end - begin + 1);
  char* stop = nullptr;
  double value = (s.size() > 2 && s[0] == '0' && (s[1] == 'x' || s[1] == 'X'))
    ? static_cast<double>(std::strtoll(s.c_str(), &stop, 16))
    : std::strtod(s.c_str(), &stop);
  return stop && *stop == '\0' ? value : std::numeric_limits<double>::quiet_NaN();
}
inline double toNumber(double value) { return value; }
inline double toNumber(bool value) { return value ? 1 : 0; }

/** Boolean(x): false for 0, NaN, the empty text and nothing, true for any other value */
template<typename T>
inline bool toBoolean(const T& value) { return truthy(value); }

/** parseInt as JavaScript has it: leading space and a sign, then digits for as long as they last; NaN if none */
inline double parseInt(const String& text, int radix = 0) {
  std::string s = text.toUtf8();
  size_t i = 0;
  while (i < s.size() && std::isspace(static_cast<unsigned char>(s[i]))) ++i;
  double sign = 1;
  if (i < s.size() && (s[i] == '+' || s[i] == '-')) sign = s[i++] == '-' ? -1 : 1;
  if ((radix == 0 || radix == 16) && i + 1 < s.size() && s[i] == '0' && (s[i + 1] == 'x' || s[i + 1] == 'X')) {
    i += 2;
    radix = 16;
  }
  if (radix == 0) radix = 10;
  if (radix < 2 || radix > 36) return std::nan("");
  double result = 0;
  size_t start = i;
  for (; i < s.size(); ++i) {
    int c = static_cast<unsigned char>(s[i]);
    int digit = std::isdigit(c) ? c - '0' : std::isalpha(c) ? std::tolower(c) - 'a' + 10 : 36;
    if (digit >= radix) break;
    result = result * radix + digit;
  }
  return i == start ? std::nan("") : sign * result;
}

/** parseFloat: the longest decimal number the text starts with, or Infinity; NaN if none */
inline double parseFloat(const String& text) {
  std::string s = text.toUtf8();
  size_t i = 0;
  while (i < s.size() && std::isspace(static_cast<unsigned char>(s[i]))) ++i;
  size_t start = i;
  if (i < s.size() && (s[i] == '+' || s[i] == '-')) ++i;
  if (s.compare(i, 8, "Infinity") == 0) return s[start] == '-' ? -INFINITY : INFINITY;
  auto digits = [&] {
    size_t from = i;
    while (i < s.size() && std::isdigit(static_cast<unsigned char>(s[i]))) ++i;
    return i - from;
  };
  size_t count = digits();
  if (i < s.size() && s[i] == '.') { ++i; count += digits(); }
  if (count == 0) return std::nan("");
  if (i < s.size() && (s[i] == 'e' || s[i] == 'E')) {
    size_t mark = i++;
    if (i < s.size() && (s[i] == '+' || s[i] == '-')) ++i;
    if (digits() == 0) i = mark;
  }
  return std::strtod(s.substr(start, i - start).c_str(), nullptr);
}

inline double Number::parseFloat(const String& text) { return gs::parseFloat(text); }
inline double Number::parseInt(const String& text, int radix) { return gs::parseInt(text, radix); }

} // namespace gs
