#pragma once

#include <cmath>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <type_traits>
// String and Array come from the runtime of the memory mode
#include "inspect.hpp"
#include "union.hpp"

namespace gs {

/**
 * console.log, error and warn, writing what Node writes: log to stdout, the other two to stderr.
 * A string, number or boolean is written as it is, and anything with parts as util.inspect does
 */
class console {
public:
  template<typename... Args>
  static void log(const Args&... args) { std::cout << line(args...) << std::endl; }

  template<typename... Args>
  static void error(const Args&... args) { std::cerr << line(args...) << std::endl; }

  template<typename... Args>
  static void warn(const Args&... args) { std::cerr << line(args...) << std::endl; }

private:
  template<typename... Args>
  static std::string line(const Args&... args) {
    std::string out;
    bool first = true;
    ((out += (first ? "" : " "), first = false, out += text(args)), ...);
    return out;
  }

  /** One whose type says what nothing is in it */
  template<typename S, typename T>
  static std::string text(const Shown<S, T>& shown) {
    if (S::own != Nothing::Unsaid && isNothing(shown.value)) {
      return S::own == Nothing::Null && !shown.missing ? "null" : "undefined";
    }
    if constexpr (std::is_same_v<S, Says<S::own>>) return text(shown.value);
    else {
      Inspector inspector;
      return inspector.value<S>(shown.value, 0);
    }
  }

  /** One argument */
  template<typename T>
  static std::string text(const T& value) {
    // an object, or what was read from one, which may be a plain string or number
    if constexpr (requires { value.gs_console(); }) return value.gs_console();
    else if constexpr (std::is_same_v<T, String>) return value.toUtf8();
    else if constexpr (std::is_same_v<T, std::nullptr_t>) return "null";
    else if constexpr (std::is_same_v<T, std::monostate>) return "undefined";
    else if constexpr (std::is_convertible_v<T, const char*>) return value;
    else if constexpr (std::is_same_v<T, bool>) return value ? "true" : "false";
    else if constexpr (std::is_arithmetic_v<T>) {
      if (value == 0 && std::signbit(static_cast<double>(value))) return "-0";
      return String::from(static_cast<double>(value)).toUtf8();
    }
    else if constexpr (requires { value.str(); value.toDouble(); }) return value.str() + "n";
    else if constexpr (std::is_base_of_v<std::exception, T>) {
      std::ostringstream out;
      out << value;
      return out.str();
    }
    else if constexpr (requires { value.has_value(); *value; }) return value.has_value() ? text(*value) : "undefined";
    // (an element or a value of a map may be handed over as a pointer to it)
    else if constexpr (std::is_pointer_v<T>) return value ? text(*value) : "null";
    else if constexpr (union_detail::is_smart_pointer<T>) return value ? text(*value) : "null";
    else if constexpr (requires { value.valueless_by_exception(); }) {
      return std::visit([](const auto& held) { return text(held); }, value);
    }
    else if constexpr (requires(Inspector in) { value.gs_inspect(in, 0); } || requires { value.slots(); value.live(0); } ||
                       requires { value.get_or_default(0); value.length(); } || requires { std::tuple_size<T>::value; }) {
      Inspector inspector;
      return inspector.value(value, 0);
    }
    else if constexpr (requires { std::cout << value; }) {
      std::ostringstream out;
      out << value;
      return out.str();
    }
    else {
      Inspector inspector;
      return inspector.value(value, 0);
    }
  }
};

} // namespace gs
