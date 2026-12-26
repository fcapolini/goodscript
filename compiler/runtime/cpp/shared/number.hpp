#pragma once

#include <concepts>
#include "truthy.hpp"

// String comes from the runtime of the memory mode
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <limits>
#include <optional>
#include <variant>

namespace gs {

template<typename... Ts> class Union;

namespace detail {
[[noreturn]] void throwDigits(const char* message);  // a RangeError
}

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

  /** With so many digits after the point. A number just between two is rounded away from zero, as in JavaScript */
  static gs::String toFixed(double value, int digits = 0) {
    if (digits < 0 || digits > 100) detail::throwDigits("toFixed() digits argument must be between 0 and 100");
    const double size = std::fabs(value);
    if (!(size < 1e21)) return gs::String::from(value);
    std::string text;
    if (isWhole(std::ldexp(size, digits + 1))) {
      // it has no more than one digit too many, so that a 5 there is all there is
      text = printed("%.*f", digits + 1, size);
      if (text.back() == '5') {
        text.pop_back();
        if (text.back() == '.') text.pop_back();
        roundUp(text);
      } else text = printed("%.*f", digits, size);
    } else text = printed("%.*f", digits, size);
    return gs::String(value < 0 ? "-" + text : text);
  }

  static gs::String toExponential(double value) {
    if (!std::isfinite(value)) return gs::String::from(value);
    // the fewest digits that read back as the number
    int count = 1;
    while (count < 17 && std::strtod(printed("%.*e", count - 1, std::fabs(value)).c_str(), nullptr) != std::fabs(value)) count++;
    return toExponential(value, count - 1);
  }
  static gs::String toExponential(double value, int digits) {
    if (!std::isfinite(value)) return gs::String::from(value);
    if (digits < 0 || digits > 100) detail::throwDigits("toExponential() argument must be between 0 and 100");
    const Digits of = significant(std::fabs(value), digits + 1);
    return gs::String((value < 0 ? "-" : "") + scientific(of));
  }

  static gs::String toPrecision(double value) { return gs::String::from(value); }
  static gs::String toPrecision(double value, int precision) {
    if (!std::isfinite(value)) return gs::String::from(value);
    if (precision < 1 || precision > 100) detail::throwDigits("toPrecision() argument must be between 1 and 100");
    const Digits of = significant(std::fabs(value), precision);
    std::string text = of.digits;
    if (of.exponent < -6 || of.exponent >= precision) text = scientific(of);
    else if (of.exponent < 0) text.insert(0, "0." + std::string(-of.exponent - 1, '0'));
    else if (of.exponent + 1 < precision) text.insert(of.exponent + 1, 1, '.');
    return gs::String(value < 0 ? "-" + text : text);
  }

private:
  static bool isWhole(double value) { return std::floor(value) == value; }

  static std::string printed(const char* format, int digits, double value) {
    char text[512];
    const int length = std::snprintf(text, sizeof text, format, digits, value);
    return std::string(text, static_cast<std::size_t>(length));
  }

  /** One more in the last place of a number that is written out */
  static void roundUp(std::string& text) {
    for (std::size_t i = text.size(); i > 0; i--) {
      if (text[i - 1] == '.') continue;
      if (text[i - 1] != '9') {
        text[i - 1]++;
        return;
      }
      text[i - 1] = '0';
    }
    text.insert(0, 1, '1');
  }

  struct Digits {
    std::string digits;
    int exponent;  // of the first of them
  };

  /** The first digits of a number, the last of them rounded up where it is just between two */
  static Digits significant(double size, int count) {
    auto read = [&](int count) {
      std::string text = printed("%.*e", count - 1, size);
      const std::size_t e = text.find('e');
      Digits of{text.substr(0, e), std::atoi(text.c_str() + e + 1)};
      if (count > 1) of.digits.erase(1, 1);
      return of;
    };
    if (size == 0) return {std::string(static_cast<std::size_t>(count), '0'), 0};
    Digits more = read(count + 1);
    if (more.digits.back() != '5' || !endsAt(size, count - more.exponent)) return read(count);
    more.digits.pop_back();
    roundUp(more.digits);
    if (static_cast<int>(more.digits.size()) > count) {
      more.digits.pop_back();
      more.exponent++;
    }
    return more;
  }

  /** Has a number no digits after so many places? (before the point, where that is less than none) */
  static bool endsAt(double size, int places) {
    if (places >= 0) return isWhole(std::ldexp(size, places));
    // (a double has no more factors of five than that)
    if (places < -22) return false;
    double unit = 1;
    for (int i = places; i < 0; i++) unit *= 10;
    return std::fmod(size, unit) == 0;
  }

  static std::string scientific(const Digits& of) {
    std::string text = of.digits;
    if (text.size() > 1) text.insert(1, 1, '.');
    return text + (of.exponent < 0 ? "e-" : "e+") + std::to_string(std::abs(of.exponent));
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
/** Of one of several types, and of undefined, which is NaN */
template<typename... Ts>
double toNumber(const Union<Ts...>& value) {
  return std::visit([](const auto& held) -> double { return toNumber(held); }, static_cast<const std::variant<Ts...>&>(value));
}
template<typename T>
double toNumber(const std::optional<T>& value) {
  return value ? toNumber(*value) : std::numeric_limits<double>::quiet_NaN();
}
/** Of null, which is 0 */
template<typename T>
double toNumberOrZero(const std::optional<T>& value) { return value ? toNumber(*value) : 0; }

/** Boolean(x): false for 0, NaN, the empty text and nothing, true for any other value */
template<typename T>
inline bool toBoolean(const T& value) { return truthy(value); }

/** The global functions, which are given numbers: TypeScript takes nothing else */
inline bool isNaN(double value) { return std::isnan(value); }
inline bool isFinite(double value) { return std::isfinite(value); }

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
