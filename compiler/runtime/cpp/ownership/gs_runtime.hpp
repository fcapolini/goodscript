#pragma once

/**
 * GoodScript Runtime Library
 * 
 * Main header that includes all GoodScript standard library wrappers.
 * Include this file in generated C++ code to get TypeScript-compatible APIs.
 * 
 * Usage:
 *   #include "gs_runtime.hpp"
 * 
 * This provides:
 *   - gs::String: TypeScript-compatible string wrapper
 *   - gs::Array<T>: TypeScript-compatible array wrapper
 *   - gs::Map<K,V>: TypeScript-compatible map wrapper
 *   - gs::Set<T>: TypeScript-compatible set wrapper
 *   - gs::Property: Type-erased value wrapper for object literal properties
 *   - gs::LiteralObject: Object literals with heterogeneous property types
 *   - gs::JSON: JSON.stringify() and JSON.parse()
 *   - gs::console: console.log(), console.error(), console.warn()
 *   - gs::Math: Math functions (sin, cos, sqrt, PI, etc.)
 *   - gs::Number: Number utilities (isNaN, isFinite, etc.)
 *   - gs::Object: Object utilities (keys, values, entries, assign, is)
 *   - gs::RegExp: Regular expression support with full JS semantics (PCRE2)
 *   - gs::Error: Error classes (Error, TypeError, RangeError, SyntaxError, etc.)
 *   - gs::Iterator<T>: TypeScript-style iterator protocol
 *   - gs::Iterable<T>: TypeScript-style iterable protocol
 *   - gs::setTimeout/clearTimeout: Timer support for async operations
 *   - gs::setInterval/clearInterval: Interval timer support
 *   - gs::FileSystem: Cross-platform filesystem operations (sync)
 *   - gs::FileSystemAsync: Async filesystem operations (requires cppcoro)
 *   - gs::shared_ptr<T>: Non-atomic shared pointer for single-threaded use
 *   - gs::weak_ptr<T>: Non-atomic weak pointer for single-threaded use
 */

#include <functional>

// Ownership mode runtime types (must be included BEFORE common files)
#include "gs_string.hpp"
#include "gs_string_builder.hpp"
#include "gs_array.hpp"
#include "../shared/map.hpp"
#include "../gs_recursive.hpp"
#include "../shared/iterator.hpp"
#include "../shared/property.hpp"
#include "../shared/json.hpp"
#include "../shared/console.hpp"
#include "../shared/math.hpp"
#include "../shared/object.hpp"
#include "../shared/number.hpp"
#include "../shared/tuple.hpp"
#include "../shared/union.hpp"
#include "../shared/date.hpp"
#include "../shared/error.hpp"
#include "../shared/timer.hpp"
#include "../shared/process.hpp"

// Memory profiling (optional, enabled with -DGS_MEMORY_PROFILE)
#ifdef GS_MEMORY_PROFILE
#include "memory-profile.hpp"
#endif

// FileSystem support (requires std::filesystem)
// Not available on wasm32-wasi and some embedded platforms
// Define GS_ENABLE_FILESYSTEM to include FileSystem support
#ifdef GS_ENABLE_FILESYSTEM
#include "../shared/filesystem.hpp"
#endif

// HTTP support (requires libcurl)
// Define GS_ENABLE_HTTP to include HTTP support
#ifdef GS_ENABLE_HTTP
#include "../shared/http.hpp"
#endif

// Promise support (requires cppcoro library)
// Only included when cppcoro headers are available (async/await usage)
#ifdef CPPCORO_TASK_HPP_INCLUDED
#include "../shared/promise.hpp"
#endif


// Regular expressions on the vendored PCRE2: link pcre2_all.c when gs::RegExp is used
#include "../shared/regexp.hpp"
#include "../shared/bigint.hpp"

// Memory management utilities
#include <memory>
#include <stdexcept>

namespace gs {

/**
 * Non-atomic shared_ptr for single-threaded performance
 * 
 * GoodScript targets single-threaded execution, so we use non-atomic
 * reference counting for better performance.
 * 
 * Note: This is a placeholder. Full implementation requires custom allocator
 * or using boost::shared_ptr with non-atomic counting.
 * For now, we use std::shared_ptr (which is atomic).
 */
template<typename T>
using shared_ptr = std::shared_ptr<T>;

/**
 * The runtime form of use<T>: a borrowed reference that knows whether its
 * target still exists. It is used like a pointer.
 *
 * - '->' throws if the target is gone; the object stays alive for the
 *   duration of the expression
 * - converting to shared_ptr<T> (passing it on) gives null if it is gone
 * - testing it, or comparing it with nullptr, asks whether it is still there
 */
template<typename T>
class weak_ptr {
public:
  weak_ptr() = default;
  weak_ptr(std::nullptr_t) {}

  template<typename U, typename = std::enable_if_t<std::is_convertible_v<U*, T*>>>
  weak_ptr(const std::shared_ptr<U>& target) : target_(target) {}

  template<typename U, typename = std::enable_if_t<std::is_convertible_v<U*, T*>>>
  weak_ptr(const weak_ptr<U>& other) : target_(other.lock()) {}

  std::shared_ptr<T> lock() const { return target_.lock(); }
  bool expired() const { return target_.expired(); }
  operator std::shared_ptr<T>() const { return lock(); }
  explicit operator bool() const { return !expired(); }

  std::shared_ptr<T> operator->() const {
    auto target = lock();
    if (!target) {
      throw std::runtime_error("use<T> accessed after its target was destroyed");
    }
    return target;
  }

  friend bool operator==(const weak_ptr& ref, std::nullptr_t) { return ref.expired(); }
  friend bool operator==(const weak_ptr& a, const weak_ptr& b) { return a.lock() == b.lock(); }
  template<typename U>
  friend bool operator==(const weak_ptr& a, const std::shared_ptr<U>& b) { return a.lock() == b; }

private:
  std::weak_ptr<T> target_;
};

/**
 * `value as T` for a class hierarchy: null stays null, and a value of another
 * type is an error rather than a reference to the wrong kind of object
 */
template<typename T, typename S>
shared_ptr<T> assert_type(const std::shared_ptr<S>& value, const char* name) {
  auto result = std::dynamic_pointer_cast<T>(value);
  if (value && !result) {
    throw std::runtime_error(std::string("type assertion failed: the value is not a ") + name);
  }
  return result;
}

template<typename T, typename S>
shared_ptr<T> assert_type(const weak_ptr<S>& value, const char* name) {
  return assert_type<T>(value.lock(), name);
}

// `value instanceof T` for a class hierarchy
template<typename T, typename S>
bool is_type(const std::shared_ptr<S>& value) {
  return std::dynamic_pointer_cast<T>(value) != nullptr;
}

template<typename T, typename S>
bool is_type(const weak_ptr<S>& value) {
  return is_type<T>(value.lock());
}

/**
 * Helper to create shared_ptr
 */
template<typename T, typename... Args>
shared_ptr<T> make_shared(Args&&... args) {
  return std::make_shared<T>(std::forward<Args>(args)...);
}

/**
 * Helper to wrap values for container push operations
 * 
 * This function intelligently wraps values based on the expected type:
 * - If PtrType is a smart pointer and value is not, wrap it
 * - Otherwise, return value as-is or move it
 */
template<typename PtrType, typename ValueType>
auto wrap_for_push(ValueType&& value) {
  if constexpr (std::is_same_v<PtrType, std::unique_ptr<typename PtrType::element_type>>) {
    // Wrapping for unique_ptr
    if constexpr (std::is_same_v<std::remove_reference_t<ValueType>, typename PtrType::element_type>) {
      // Value is raw element type, wrap it
      return std::make_unique<typename PtrType::element_type>(std::forward<ValueType>(value));
    } else {
      // Value is already unique_ptr or compatible, move it
      return std::forward<ValueType>(value);
    }
  } else if constexpr (std::is_same_v<PtrType, shared_ptr<typename PtrType::element_type>>) {
    // Wrapping for shared_ptr
    if constexpr (std::is_same_v<std::remove_reference_t<ValueType>, typename PtrType::element_type>) {
      // Value is raw element type, wrap it
      return make_shared<typename PtrType::element_type>(std::forward<ValueType>(value));
    } else {
      // Value is already shared_ptr or compatible, move it
      return std::forward<ValueType>(value);
    }
  } else {
    // Not a smart pointer type, just forward the value
    return std::forward<ValueType>(value);
  }
}

// Type name helpers for runtime typeof checks
template<typename T>
inline String type_name(const T& value);

template<typename T>
inline String typeOf(const T& value);

// Type name helpers for runtime typeof checks (implementation)
template<typename T>
inline String type_name(const T& value) {
  // Anything that can be called is a function, and any other object is an object
  if constexpr (requires { &T::operator(); }) return String("function");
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

template<typename R, typename... A>
inline String type_name(const std::function<R(A...)>&) {
  return String("function");
}

// A union says what the value it holds is
template<typename... Ts>
inline String type_name(const Union<Ts...>& value) {
  return std::visit([](const auto& held) { return type_name(held); }, static_cast<const std::variant<Ts...>&>(value));
}

// typeof operator implementation (JavaScript-compatible)
template<typename T>
inline String typeOf(const T& value) {
  return type_name(value);
}

} // namespace gs
