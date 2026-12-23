/**
 * GoodScript GC Runtime Header
 * 
 * Unified header for GC mode compilation.
 * Includes MPS allocator and GC-based runtime types.
 */

#pragma once

#define GS_GC_MODE  // Define GS_GC_MODE for conditional compilation

// MPS (Memory Pool System) garbage collector
#include "allocator.hpp"
#include "allocator-bump.hpp"  // Fast bump allocator for short-lived objects

// Memory profiling (optional, enabled with -DGS_MEMORY_PROFILE)
#ifdef GS_MEMORY_PROFILE
#include "memory-profile.hpp"
#endif

// GC runtime types (must be included BEFORE common files)
#include "string.hpp"
#include "string-builder.hpp"
#include "array.hpp"
#include "../shared/map.hpp"
#include "../gs_recursive.hpp"
#include "../shared/number.hpp"
#include "../shared/date.hpp"
#include "../shared/error.hpp"
#include <cppcoro/task.hpp>
#include <cppcoro/sync_wait.hpp>
#include "../shared/promise.hpp"  // Promise wrapper for async operations
#include "../shared/iterator.hpp"
#include "../shared/timer.hpp"
#include "../shared/process.hpp"
#include "../shared/console.hpp"
#include "../shared/math.hpp"
#include "../shared/property.hpp"
#include "../shared/json.hpp"
#include "../shared/object.hpp"
#include "../shared/tuple.hpp"
#include "../shared/union.hpp"

// FileSystem support (requires std::filesystem)
// Not available on wasm32-wasi and some embedded platforms
#ifdef GS_ENABLE_FILESYSTEM
#include "../shared/filesystem.hpp"
#endif

// HTTP support (requires cpp-httplib, header-only)
#ifdef GS_ENABLE_HTTP
#include "http-httplib.hpp"
#endif

// Regular expressions on the vendored PCRE2: link pcre2_all.c when gs::RegExp is used
#include "../shared/regexp.hpp"
#include "../shared/bigint.hpp"

#include <iostream>
#include <sstream>
#include <optional>
#include <stdexcept>
#include <cmath>
#include <limits>

namespace gs {

// Global functions
inline int64_t parseInt(const String& str, int base = 10) {
  return std::strtoll(str.toUtf8().c_str(), nullptr, base);
}

inline double parseFloat(const String& str) {
  return std::strtod(str.toUtf8().c_str(), nullptr);
}

inline bool isNaN(double value) {
  return std::isnan(value);
}

inline bool isFinite(double value) {
  return std::isfinite(value);
}

// Type name helpers for runtime typeof checks
template<typename T>
inline String type_name(const T& value) {
  // Default: use typeid for class types
  // This returns "object" for any non-primitive type
  return String("object");
}

// Specializations for primitive types
inline String type_name(double value) {
  return String("number");
}

inline String type_name(int value) {
  return String("number");
}

inline String type_name(float value) {
  return String("number");
}

inline String type_name(bool value) {
  return String("boolean");
}

inline String type_name(const String& value) {
  return String("string");
}

inline String type_name(const char* value) {
  return String("string");
}

// For optionals, unwrap and check inner type
template<typename T>
inline String type_name(const std::optional<T>& value) {
  if (value.has_value()) {
    return type_name(value.value());
  }
  return String("undefined");
}

// typeof operator implementation (JavaScript-compatible)
template<typename T>
inline String typeOf(const T& value) {
  return type_name(value);
}

// `value as T` for a class hierarchy: null stays null, and a value of another
// type is an error rather than a pointer to the wrong kind of object
template<typename T, typename S>
inline T* assert_type(S* value, const char* name) {
  T* result = dynamic_cast<T*>(value);
  if (value && !result) {
    throw std::runtime_error(std::string("type assertion failed: the value is not a ") + name);
  }
  return result;
}

// `value instanceof T` for a class hierarchy
template<typename T, typename S>
inline bool is_type(S* value) {
  return dynamic_cast<T*>(value) != nullptr;
}

} // namespace gs

