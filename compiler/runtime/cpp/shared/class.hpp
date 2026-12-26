#pragma once

/**
 * A class held as a value, for both memory modes: `{ P }`, or what is given for a `new () => Shape`.
 *
 * It is called to make an instance, and knows which class it is, so that two of them can be compared
 * and an object can be asked whether it is of it.
 */

#include <functional>
#include <string>
#include <utility>
#include "../gs_fewer.hpp"
#include "dynamic.hpp"
#include "error.hpp"

namespace gs {

/** What is known of a class. There is one of these for each, whose address says which it is */
struct ClassInfo {
  const char* name;
  const char* base;  // the class it extends, if any (null for a class of the language's)
  bool (*holds)(const AnyObject&);
};

/** That of the class whose instances are held as a T: an A*, a shared_ptr<A>, or an Error */
template<typename T>
const ClassInfo* classInfo(const char* name, const char* base) {
  static const ClassInfo info{name, base, [](const AnyObject& value) { return is<T>(value); }};
  return &info;
}

template<typename Signature> class Class;

template<typename R, typename... Args>
class Class<R(Args...)> {
public:
  using Made = R;
  Class() = default;
  Class(std::nullptr_t) {}
  Class(std::nullopt_t) {}

  /** (without a function to make one, it is an abstract class) */
  explicit Class(const ClassInfo* info) : info_(info) {}
  template<typename F>
  Class(const ClassInfo* info, F&& make) : info_(info), make_(fewer(std::forward<F>(make))) {}

  /** One that gives something more specific, or takes less */
  template<typename Other>
    requires (!std::is_same_v<Other, R(Args...)> && std::is_convertible_v<typename Class<Other>::Made, R>)
  Class(const Class<Other>& other) : info_(other.info()) {
    if (other.canMake()) make_ = fewer(other);
  }

  R operator()(Args... args) const {
    if (!make_) throw TypeError(info_ ? String("Cannot create an instance of an abstract class") : String("undefined is not a constructor"));
    return make_(std::forward<Args>(args)...);
  }

  explicit operator bool() const { return info_ != nullptr; }
  bool canMake() const { return static_cast<bool>(make_); }
  const ClassInfo* info() const { return info_; }
  String name() const { return String(info_ ? info_->name : ""); }
  bool holds(const AnyObject& value) const { return info_ && info_->holds(value); }

  template<typename Other>
  bool operator==(const Class<Other>& other) const { return info_ == other.info(); }
  bool operator==(std::nullptr_t) const { return !info_; }
  bool operator==(std::nullopt_t) const { return !info_; }

  /** (JavaScript writes the whole of the class out) */
  String gs_text() const { return info_ ? String("class ") + name() + String(" { }") : String("undefined"); }

  std::string gs_inspect(Inspector&, int) const {
    if (!info_) return "undefined";
    if (!info_->base) return std::string("[Function: ") + info_->name + "]";
    return std::string("[class ") + info_->name + (*info_->base ? std::string(" extends ") + info_->base : "") + "]";
  }

private:
  const ClassInfo* info_ = nullptr;
  std::function<R(Args...)> make_;
};

template<typename Signature>
inline String type_name(const Class<Signature>& value) { return String(value ? "function" : "undefined"); }

}  // namespace gs

template<typename Signature>
struct std::hash<gs::Class<Signature>> {
  std::size_t operator()(const gs::Class<Signature>& value) const { return std::hash<const void*>{}(value.info()); }
};
