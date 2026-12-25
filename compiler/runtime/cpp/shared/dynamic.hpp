#pragma once

// A value of the type `object`: any object of the program's, whatever it is. It keeps the
// handle (a pointer, an array, a Map...) along with how that one is written, and can be
// asked whether it is of a class. Included after the rest of the runtime.

#include "counted.hpp"
#include <algorithm>
#include <cstddef>
#include <functional>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <typeinfo>

namespace gs {

namespace object_detail {
template<typename T> struct IsOptional : std::false_type {};
template<typename T> struct IsOptional<std::optional<T>> : std::true_type {};
template<typename T> struct IsShared : std::false_type {};
template<typename T> struct IsShared<Counted<T>> : std::true_type {};

/** Is it something that `object` stands for? (not a string, a number or another primitive) */
template<typename T>
constexpr bool isObject =
  (std::is_pointer_v<T> && !std::is_same_v<std::remove_cv_t<std::remove_pointer_t<T>>, char>) ||
  (std::is_class_v<T> && !std::is_same_v<T, String> && !std::is_same_v<T, BigInt> && !IsOptional<T>::value);
}

class AnyObject {
  struct Held {
    virtual ~Held() = default;
    virtual String text() const = 0;
    virtual String json() const = 0;
    virtual std::string inspect(Inspector& in, int depth) const = 0;
    virtual bool same(const Held& other) const = 0;
    virtual std::size_t hash() const = 0;
    virtual Members members() const = 0;
    virtual std::string console() const = 0;
    virtual bool truthy() const = 0;
    virtual const char* typeName() const = 0;
    /** The pointer to an instance of a class, thrown: a catch takes it as any of its bases */
    virtual void throwPointer() const {}
    virtual Counted<void> owner() const { return nullptr; }
  };

  template<typename T>
  struct Box : Held {
    T value;
    explicit Box(const T& v) : value(v) {}
    std::string console() const override {
      if constexpr (std::is_same_v<T, String>) return value.toUtf8();
      else {
        Inspector in;
        return in.value(value, 0);
      }
    }
    const char* typeName() const override {
      if constexpr (std::is_same_v<T, String>) return "string";
      else if constexpr (std::is_same_v<T, bool>) return "boolean";
      else if constexpr (std::is_arithmetic_v<T>) return "number";
      else if constexpr (std::is_same_v<T, BigInt>) return "bigint";
      else if constexpr (requires { &T::operator(); }) return "function";
      else return "object";
    }
    bool truthy() const override {
      // (an object is true; a string or a number among an object's values may not be)
      if constexpr (std::is_same_v<T, String> || std::is_arithmetic_v<T>) return gs::truthy(value);
      else return true;
    }
    Members members() const override {
      Members out;
      if constexpr (requires { value->gs_members(out); }) value->gs_members(out);
      else if constexpr (requires { value.gs_members(out); }) value.gs_members(out);
      else if constexpr (std::is_same_v<T, String>) return out;
      else if constexpr (requires { value.length(); value.get_or_default(0); }) {
        for (int i = 0; i < static_cast<int>(value.length()); ++i) {
          out.fields.push_back(String::from(i));
          out.values.push_back(AnyObject::of(value.get_or_default(i)));
        }
        for (const char* name : {"length", "push", "pop", "shift", "unshift", "slice", "splice", "map", "filter",
                                 "reduce", "forEach", "find", "indexOf", "includes", "join", "sort", "concat"}) {
          out.methods.push_back(String(name));
        }
      } else if constexpr (requires { std::tuple_size<T>::value; }) {
        std::apply([&](const auto&... elements) {
          (out.values.push_back(AnyObject::of(elements)), ...);
        }, value);
        for (std::size_t i = 0; i < std::tuple_size_v<T>; ++i) out.fields.push_back(String::from(static_cast<int>(i)));
        out.methods.push_back(String("length"));
      } else if constexpr (requires { value.slots(); value.live(0); value.slot(0).first; }) {
        if constexpr (requires { T::isRecord; }) {
          value.list([&](const auto& key, const auto& held) {
            out.fields.push_back(String::from(key));
            out.values.push_back(AnyObject::of(held));
          });
        } else {
          for (const char* name : {"size", "get", "set", "has", "delete", "clear", "forEach", "keys", "values", "entries"}) {
            out.methods.push_back(String(name));
          }
        }
      } else if constexpr (requires { value.slots(); value.live(0); }) {
        for (const char* name : {"size", "add", "has", "delete", "clear", "forEach", "keys", "values", "entries"}) {
          out.methods.push_back(String(name));
        }
      }
      return out;
    }
    String text() const override {
      if constexpr (requires { String::from(value); }) return String::from(value);
      else return String("[object Object]");
    }
    String json() const override { return JSON::stringify(value); }
    std::string inspect(Inspector& in, int depth) const override { return in.value(value, depth); }
    bool same(const Held& other) const override {
      const auto* box = dynamic_cast<const Box*>(&other);
      if (!box) return false;
      // a handle says whether it is the same one; a plain struct is the one that was put in
      if constexpr (requires(const T& a) { { a == a } -> std::convertible_to<bool>; }) return value == box->value;
      else return this == box;
    }
    std::size_t hash() const override {
      if constexpr (requires { std::hash<T>{}(value); }) return std::hash<T>{}(value);
      else return typeid(T).hash_code();
    }
    void throwPointer() const override {
      if constexpr (std::is_pointer_v<T>) throw value;
      else if constexpr (object_detail::IsShared<T>::value) throw value.get();
    }
    Counted<void> owner() const override {
      if constexpr (object_detail::IsShared<T>::value) return value;
      else return nullptr;
    }
  };

  std::shared_ptr<const Held> held_;

public:
  /** null, and undefined */
  AnyObject() = default;
  AnyObject(std::nullptr_t) {}
  AnyObject(std::nullopt_t) {}

  template<typename T>
    requires (object_detail::isObject<std::decay_t<T>> && !std::is_same_v<std::decay_t<T>, AnyObject>)
  AnyObject(const T& value) {
    if constexpr (std::is_pointer_v<T> || object_detail::IsShared<T>::value) {
      if (!value) return;
    }
    held_ = std::make_shared<Box<std::decay_t<T>>>(value);
  }

  template<typename T>
  AnyObject(const std::optional<T>& value) {
    if (value) *this = AnyObject(*value);
  }

  explicit operator bool() const { return held_ && held_->truthy(); }
  bool isEmpty() const { return !held_; }
  String toString() const { return gs_text(); }
  String gs_typeof() const { return String(held_ ? held_->typeName() : "object"); }
  std::string gs_console() const { return held_ ? held_->console() : "null"; }

  /** Anything at all, as what is read from an object may be: a string or a number too */
  template<typename T>
  static AnyObject of(const T& value) {
    if constexpr (std::is_same_v<T, AnyObject>) return value;
    else if constexpr (object_detail::IsOptional<T>::value) return value ? of(*value) : AnyObject();
    else if constexpr (std::is_same_v<T, std::nullptr_t> || std::is_same_v<T, std::monostate>) return AnyObject();
    else if constexpr (requires { value.valueless_by_exception(); }) {
      // a union: whichever it holds
      return std::visit([](const auto& held) { return of(held); }, value);
    }
    else if constexpr (std::is_arithmetic_v<T> && !std::is_same_v<T, bool> && !std::is_same_v<T, double>) {
      return of(static_cast<double>(value));
    } else {
      if constexpr (std::is_pointer_v<T> || object_detail::IsShared<T>::value) {
        if (!value) return AnyObject();
      }
      AnyObject object;
      object.held_ = std::make_shared<Box<T>>(value);
      return object;
    }
  }

  /** `Object.keys(o)` */
  Array<String> keys() const {
    Array<String> out;
    if (held_) {
      for (const String& name : held_->members().fields) out.push(name);
    }
    return out;
  }

  /** `Object.values(o)` and `Object.entries(o)` */
  Array<AnyObject> values() const {
    Array<AnyObject> out;
    if (held_) {
      for (const AnyObject& value : held_->members().values) out.push(value);
    }
    return out;
  }
  Array<std::tuple<String, AnyObject>> entries() const {
    Array<std::tuple<String, AnyObject>> out;
    if (held_) {
      const Members members = held_->members();
      for (std::size_t i = 0; i < members.values.size(); ++i) out.push({members.fields[i], members.values[i]});
    }
    return out;
  }

  /** `name in o` */
  bool has(const String& name) const {
    if (!held_) return false;
    const Members members = held_->members();
    for (const auto* names : {&members.fields, &members.methods}) {
      for (const String& each : *names) {
        if (each == name) return true;
      }
    }
    // what every object has
    return name == String("toString") || name == String("valueOf") ||
      name == String("hasOwnProperty") || name == String("constructor");
  }

  /** `Object.hasOwn(o, name)`: a field, but not a method of its class (an array's length is its own) */
  bool hasOwn(const String& name) const {
    if (!held_) return false;
    const Members members = held_->members();
    for (const String& each : members.fields) {
      if (each == name) return true;
    }
    return name == String("length") && std::find(members.methods.begin(), members.methods.end(), name) != members.methods.end();
  }

  String gs_text() const { return held_ ? held_->text() : String("null"); }
  String gs_json() const { return held_ ? held_->json() : String("null"); }
  std::string gs_inspect(Inspector& in, int depth) const { return held_ ? held_->inspect(in, depth) : "null"; }
  std::size_t gs_hash() const { return held_ ? held_->hash() : 0; }

  friend bool operator==(const AnyObject& a, const AnyObject& b) {
    if (!a.held_ || !b.held_) return a.held_ == b.held_;
    return a.held_->same(*b.held_);
  }
  friend bool operator==(const AnyObject& a, std::nullptr_t) { return !a.held_; }
  /** `v === 1`, where v was read from an object */
  template<typename V>
    requires (std::is_arithmetic_v<V> || std::is_same_v<V, String>)
  friend bool operator==(const AnyObject& a, const V& b) { return a == AnyObject::of(b); }

  template<typename T>
  T get() const {
    if (const auto* box = held_ ? dynamic_cast<const Box<T>*>(held_.get()) : nullptr) return box->value;
    throw std::runtime_error("the object is not of the type it was said to be");
  }

  /** The value, if it is held as just that type */
  template<typename T>
  const T* peek() const {
    const auto* box = dynamic_cast<const Box<T>*>(held_.get());
    return box ? &box->value : nullptr;
  }

  /** It as the type P (a pointer to a class, counted or not), or nothing if it is not one */
  template<typename P>
  P find() const {
    if (!held_) return P{};
    if (const auto* box = dynamic_cast<const Box<P>*>(held_.get())) return box->value;
    // an instance of a class that extends the one asked for
    if constexpr (std::is_pointer_v<P> || object_detail::IsShared<P>::value) {
      using C = std::remove_pointer_t<decltype(std::to_address(std::declval<P>()))>;
      if constexpr (std::is_polymorphic_v<C>) {
        try {
          held_->throwPointer();
        } catch (C* instance) {
          if constexpr (std::is_pointer_v<P>) return instance;
          else return P(held_->owner(), instance);
        } catch (...) {
        }
      }
    }
    return P{};
  }
};

/** `o instanceof C`, and what it then is */
template<typename P>
bool is(const AnyObject& value) { return value.find<P>() != nullptr; }

/** `typeof v`, where v may be held as an object, or be anything already */
template<typename V>
String typeOfValue(const V& value) {
  if constexpr (std::is_same_v<V, AnyObject>) return value.gs_typeof();
  else if constexpr (object_detail::IsOptional<V>::value) return value ? typeOfValue(*value) : String("object");
  else if constexpr (requires { value.valueless_by_exception(); }) {
    return std::visit([](const auto& held) { return typeOfValue(held); }, value);
  } else if constexpr (std::is_same_v<V, String>) return String("string");
  else if constexpr (std::is_same_v<V, bool>) return String("boolean");
  else if constexpr (std::is_arithmetic_v<V>) return String("number");
  else if constexpr (std::is_same_v<V, BigInt>) return String("bigint");
  else if constexpr (requires { &V::operator(); }) return String("function");
  else return String("object");
}

/** `v as T`, where v may be held as an object or may be a T already */
template<typename T, typename V>
auto cast(const V& value) {
  if constexpr (std::is_same_v<V, AnyObject>) return as<T>(value);
  else return value;
}

/** It as what `as` says it is: a plain object, an array and the like have to be just that */
template<typename P>
P as(const AnyObject& value) {
  if constexpr (std::is_pointer_v<P> || object_detail::IsShared<P>::value) return value.find<P>();
  else if constexpr (std::is_arithmetic_v<P> && !std::is_same_v<P, bool>) return static_cast<P>(value.get<double>());
  else return value.get<P>();
}

} // namespace gs

template<>
struct std::hash<gs::AnyObject> {
  std::size_t operator()(const gs::AnyObject& value) const { return value.gs_hash(); }
};
