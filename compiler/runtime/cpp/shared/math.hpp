#pragma once

#include <cmath>
#include <cstdint>
#include <limits>

namespace gs {

// JavaScript's ToInt32 and ToUint32, which the bitwise operators apply to their operands
inline int32_t toInt32(double x) {
  if (!std::isfinite(x)) return 0;
  double m = std::fmod(std::trunc(x), 4294967296.0);
  if (m < 0) m += 4294967296.0;
  return static_cast<int32_t>(static_cast<uint32_t>(m));
}

inline uint32_t toUint32(double x) {
  return static_cast<uint32_t>(toInt32(x));
}

/**
 * `a % b`. Whole numbers are divided as integers, many times faster than fmod, which works out
 * a bit of the result at a time. The remainder has the sign of a, also where it is zero
 */
inline double remainder(double a, double b) {
  if (std::abs(a) < 2147483648.0 && std::abs(b) < 2147483648.0) [[likely]] {
    const auto x = static_cast<int32_t>(a), y = static_cast<int32_t>(b);
    // (the smallest integer, which divided by -1 would not fit, is not among them)
    if (x == a && y == b && y != 0) [[likely]] return std::copysign(static_cast<double>(x % y), a);
  } else if (std::abs(a) <= 9007199254740992.0 && std::abs(b) <= 9007199254740992.0) {
    const auto x = static_cast<int64_t>(a), y = static_cast<int64_t>(b);
    if (x == a && y == b && y != 0) return std::copysign(static_cast<double>(x % y), a);
  }
  return std::fmod(a, b);
}

/** The same number, which the C++ compiler does not take for a constant: see endsAtLimit in whole-numbers.ts */
inline double unfolded(double value) {
  volatile double held = value;
  return held;
}

/**
 * Math - Mathematical functions and constants
 * Provides TypeScript-compatible Math API
 */
class Math {
public:
  // Mathematical constants
  static constexpr double PI = 3.141592653589793;
  static constexpr double E = 2.718281828459045;
  static constexpr double LN2 = 0.6931471805599453;
  static constexpr double LN10 = 2.302585092994046;
  static constexpr double LOG2E = 1.4426950408889634;
  static constexpr double LOG10E = 0.4342944819032518;
  static constexpr double SQRT1_2 = 0.7071067811865476;
  static constexpr double SQRT2 = 1.4142135623730951;

  // Basic functions
  static double abs(double x) {
    return std::abs(x);
  }

  static double ceil(double x) {
    return std::ceil(x);
  }

  static double floor(double x) {
    return std::floor(x);
  }

  static double round(double x) {
    // JavaScript Math.round rounds half towards positive infinity
    // e.g., Math.round(3.5) = 4, Math.round(-3.5) = -3
    // This is "round half up" behavior
    return std::floor(x + 0.5);
  }

  static double cbrt(double x) { return std::cbrt(x); }
  static double log1p(double x) { return std::log1p(x); }
  static double expm1(double x) { return std::expm1(x); }
  static double fround(double x) { return static_cast<double>(static_cast<float>(x)); }
  static double clz32(double x) {
    uint32_t n = toUint32(x);
    int count = 0;
    for (uint32_t bit = 0x80000000u; bit && !(n & bit); bit >>= 1) ++count;
    return count;
  }
  static double imul(double a, double b) { return static_cast<int32_t>(toUint32(a) * toUint32(b)); }

  template<typename... Rest>
  static double hypot(Rest... values) {
    double result = 0;
    ((result = std::hypot(result, static_cast<double>(values))), ...);
    return result;
  }

  static double trunc(double x) {
    return std::trunc(x);
  }

  // Power and logarithm
  static double sqrt(double x) {
    return std::sqrt(x);
  }

  static double pow(double base, double exponent) {
    return std::pow(base, exponent);
  }

  static double exp(double x) {
    return std::exp(x);
  }

  static double log(double x) {
    return std::log(x);
  }

  static double log10(double x) {
    return std::log10(x);
  }

  static double log2(double x) {
    return std::log2(x);
  }

  // Trigonometric functions
  static double sin(double x) {
    return std::sin(x);
  }

  static double cos(double x) {
    return std::cos(x);
  }

  static double tan(double x) {
    return std::tan(x);
  }

  static double asin(double x) {
    return std::asin(x);
  }

  static double acos(double x) {
    return std::acos(x);
  }

  static double atan(double x) {
    return std::atan(x);
  }

  static double atan2(double y, double x) {
    return std::atan2(y, x);
  }

  // Hyperbolic functions
  static double sinh(double x) {
    return std::sinh(x);
  }

  static double cosh(double x) {
    return std::cosh(x);
  }

  static double tanh(double x) {
    return std::tanh(x);
  }

  static double asinh(double x) {
    return std::asinh(x);
  }

  static double acosh(double x) {
    return std::acosh(x);
  }

  static double atanh(double x) {
    return std::atanh(x);
  }

  // Min/max take any number of arguments, as in JavaScript
  static double min() {
    return std::numeric_limits<double>::infinity();
  }

  static double min(double a) {
    return a;
  }

  static double min(double a, double b) {
    return std::min(a, b);
  }

  template <typename... Rest>
  static double min(double a, double b, double c, Rest... rest) {
    return min(std::min(a, b), c, static_cast<double>(rest)...);
  }


  // Math.min(...xs) takes the array in one piece
  template <typename Items>
  static auto min(const Items& xs) -> decltype(xs.get_or_default(0), double()) {
    double result = std::numeric_limits<double>::infinity();
    for (int i = 0; i < static_cast<int>(xs.length()); i++) result = std::min(result, static_cast<double>(xs.get_or_default(i)));
    return result;
  }

  // Math.max(...xs) takes the array in one piece
  template <typename Items>
  static auto max(const Items& xs) -> decltype(xs.get_or_default(0), double()) {
    double result = -std::numeric_limits<double>::infinity();
    for (int i = 0; i < static_cast<int>(xs.length()); i++) result = std::max(result, static_cast<double>(xs.get_or_default(i)));
    return result;
  }

  static double max() {
    return -std::numeric_limits<double>::infinity();
  }

  static double max(double a) {
    return a;
  }

  static double max(double a, double b) {
    return std::max(a, b);
  }

  template <typename... Rest>
  static double max(double a, double b, double c, Rest... rest) {
    return max(std::max(a, b), c, static_cast<double>(rest)...);
  }

  // Random (simplified - returns value in [0, 1))
  static double random() {
    return static_cast<double>(std::rand()) / static_cast<double>(RAND_MAX);
  }

  // Sign
  static double sign(double x) {
    if (x > 0) return 1.0;
    if (x < 0) return -1.0;
    return x; // preserves +0, -0, NaN
  }
};

} // namespace gs
