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
#include <tuple>
#include <type_traits>
#include <typeinfo>
#include <variant>

namespace gs {

namespace object_detail {
/** Can two of them be compared? (C++ says so of any tuple, and fails when what one holds cannot be) */
template<typename T>
struct Comparable : std::bool_constant<requires(const T& a) { { a == a } -> std::convertible_to<bool>; }> {};
template<typename... Ts> struct Comparable<std::tuple<Ts...>> : std::bool_constant<(Comparable<Ts>::value && ...)> {};
template<typename... Ts> struct Comparable<std::variant<Ts...>> : std::bool_constant<(Comparable<Ts>::value && ...)> {};
template<typename... Ts> struct Comparable<Union<Ts...>> : Comparable<std::variant<Ts...>> {};
template<typename T> struct Comparable<std::optional<T>> : Comparable<T> {};
template<typename T> constexpr bool comparable = Comparable<T>::value;

template<typename T> struct IsOptional : std::false_type {};
template<typename T> struct IsOptional<std::optional<T>> : std::true_type {};
template<typename T> struct IsShared : std::false_type {};
template<typename T> struct IsShared<Counted<T>> : std::true_type {};
template<typename T> struct IsPromise : std::false_type {};
template<typename T> struct IsPromise<Promise<T>> : std::true_type {};

/** An error, kept as the class it is of, however it was held when it was given */
struct AnyError {
  std::exception_ptr kept;
  const Error* error = nullptr;
  explicit AnyError(const Error& given) {
    try {
      given.gs_raise();
    } catch (const Error& same) {
      kept = std::current_exception();
      error = &same;
    }
  }
  bool operator==(const AnyError& other) const { return error == other.error; }
  std::string gs_inspect(Inspector& in, int depth) const { return in.value(*error, depth); }
};

/** Is it something that `object` stands for? (not a string, a number or another primitive) */
template<typename T>
constexpr bool isObject =
  (std::is_pointer_v<T> && !std::is_same_v<std::remove_cv_t<std::remove_pointer_t<T>>, char>) ||
  (std::is_class_v<T> && !std::is_same_v<T, String> && !std::is_same_v<T, BigInt> && !IsOptional<T>::value);
}

class AnyObject {
  /** The address of this tells the type T from others, more quickly than a dynamic_cast does */
  template<typename T>
  static inline const char tag = 0;

  struct Held {
    const char* const type;
    explicit Held(const char* type) : type(type) {}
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
    /** The instance of a class as the class of that classId, if it is of that or of one that extends it */
    virtual const void* find(const void*) const { return nullptr; }
    virtual Counted<void> owner() const { return nullptr; }
    /** Where the instance of a class is, whichever of its bases it is held as */
    virtual const void* address() const { return nullptr; }
    /** It as an error, if it is one */
    virtual const Error* error() const { return nullptr; }
    /** The class of the language's that it is of: Array, Map, Set, ... */
    virtual const char* className() const = 0;
  };

  template<typename T>
  struct Box : Held {
    T value;
    explicit Box(const T& v) : Held(&tag<T>), value(v) {}
    std::string console() const override {
      if constexpr (std::is_same_v<T, String>) return value.toUtf8();
      else {
        Inspector in;
        return in.value(value, 0);
      }
    }
    const void* address() const override {
      if constexpr (std::is_pointer_v<T> || object_detail::IsShared<T>::value) {
        if constexpr (std::is_polymorphic_v<std::remove_cvref_t<decltype(*value)>>) return dynamic_cast<const void*>(std::to_address(value));
        else return std::to_address(value);
      } else return nullptr;
    }
    const Error* error() const override {
      if constexpr (std::is_same_v<T, object_detail::AnyError>) return value.error;
      else if constexpr (requires { static_cast<const Error*>(std::to_address(value)); }) return std::to_address(value);
      else return nullptr;
    }
    const char* className() const override {
      if constexpr (std::is_same_v<T, String> || std::is_arithmetic_v<T>) return "";
      else if constexpr (requires { value.length(); value.get_or_default(0); } || requires { std::tuple_size<T>::value; }) return "Array";
      else if constexpr (requires { T::isRecord; }) return "Object";
      else if constexpr (requires { value.slots(); value.live(0); value.slot(0).first; }) return "Map";
      else if constexpr (requires { value.slots(); value.live(0); }) return "Set";
      else if constexpr (requires { value.get_source(); value.get_flags(); }) return "RegExp";
      else if constexpr (object_detail::IsPromise<T>::value) return "Promise";
      else return "";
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
      if (const void* here = address()) return here == other.address();
      if (other.type != &tag<T>) return false;
      const auto* box = static_cast<const Box*>(&other);
      // a handle says whether it is the same one; a plain struct is the one that was put in
      if constexpr (object_detail::comparable<T>) return value == box->value;
      else return this == box;
    }
    std::size_t hash() const override {
      if (const void* here = address()) return std::hash<const void*>{}(here);
      else if constexpr (requires { std::hash<T>{}(value); }) return std::hash<T>{}(value);
      else return typeid(T).hash_code();
    }
    const void* find(const void* id) const override {
      if constexpr (requires { value->gs_find(id); }) return value->gs_find(id);
      else return nullptr;
    }
    Counted<void> owner() const override {
      if constexpr (object_detail::IsShared<T>::value) return value;
      else return nullptr;
    }
  };

  Counted<const Held> held_;
  bool null_ = false;  // where there is nothing: is that null, and not undefined?

public:
  /** undefined, and null */
  AnyObject() = default;
  AnyObject(std::nullptr_t) : null_(true) {}
  AnyObject(std::nullopt_t) {}

  /** Whatever is given where an `object` or an `unknown` is wanted */
  template<typename T>
    requires (!std::is_same_v<std::decay_t<T>, AnyObject> && !std::is_same_v<T, std::nullptr_t> && !std::is_same_v<T, std::nullopt_t>)
  AnyObject(const T& value) : AnyObject(of(value)) {}

  /** What may be null, and not undefined */
  template<typename T>
  static AnyObject orNull(const T& value) {
    AnyObject held = of(value);
    held.null_ = held.isEmpty();
    return held;
  }

  explicit operator bool() const { return held_ && held_->truthy(); }
  bool isEmpty() const { return !held_; }
  String toString() const { return gs_text(); }
  String gs_typeof() const { return String(held_ ? held_->typeName() : null_ ? "object" : "undefined"); }
  bool isTypeof(const char* name) const { return std::string_view(held_ ? held_->typeName() : null_ ? "object" : "undefined") == name; }
  const char* nothing() const { return null_ ? "null" : "undefined"; }
  bool isNull() const { return !held_ && null_; }
  bool isUndefined() const { return !held_ && !null_; }
  bool isA(const char* name) const { return held_ && std::string_view(held_->className()) == name; }
  bool isA(const String& name) const { return held_ && held_->className() == name.toUtf8(); }
  const Error* error() const { return held_ ? held_->error() : nullptr; }
  std::string gs_console() const { return held_ ? held_->console() : nothing(); }

  /** Anything at all, as what is read from an object may be: a string or a number too */
  template<typename T>
  static AnyObject of(const T& value) {
    if constexpr (std::is_same_v<T, AnyObject>) return value;
    else if constexpr (object_detail::IsOptional<T>::value) return value ? of(*value) : AnyObject();
    else if constexpr (std::is_same_v<T, std::monostate>) return AnyObject();
    else if constexpr (std::is_same_v<T, std::nullptr_t>) return AnyObject(nullptr);
    else if constexpr (std::is_base_of_v<Error, T>) return of(object_detail::AnyError(value));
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
      object.held_ = makeCounted<Box<T>>(value);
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

  /** `o[name]`, where o was found to have it */
  AnyObject property(const String& name) const {
    if (!held_) throw TypeError(String((std::string("Cannot read properties of ") + nothing()).c_str()));
    const Members members = held_->members();
    for (std::size_t i = 0; i < members.fields.size() && i < members.values.size(); ++i) {
      if (members.fields[i] == name) return members.values[i];
    }
    if (const Error* error = held_->error()) {
      if (name == String("message")) return of(error->message);
      if (name == String("name")) return of(error->name());
    }
    if (name == String("length") && isA("Array")) return of(static_cast<double>(members.values.size()));
    return AnyObject();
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

  String gs_text() const { return held_ ? held_->text() : String(nothing()); }
  String gs_json() const { return held_ ? held_->json() : String("null"); }
  std::string gs_inspect(Inspector& in, int depth) const { return held_ ? held_->inspect(in, depth) : nothing(); }
  std::size_t gs_hash() const { return held_ ? held_->hash() : 0; }

  // (only of what is an AnyObject already: anything can be made one, which is not to be done to compare it)
  template<std::same_as<AnyObject> A>
  friend bool operator==(const A& a, const A& b) {
    if (!a.held_ || !b.held_) return a.held_ == b.held_ && a.null_ == b.null_;
    return a.held_->same(*b.held_);
  }
  template<std::same_as<AnyObject> A>
  friend bool operator==(const A& a, std::nullptr_t) { return !a.held_; }
  /** `v === 1`, where v was read from an object */
  template<std::same_as<AnyObject> A, typename V>
    requires (!std::is_same_v<V, AnyObject> && !std::is_same_v<V, std::nullptr_t>)
  friend bool operator==(const A& a, const V& b) { return a == AnyObject::of(b); }

  template<typename T>
  T get() const {
    if (const T* value = held_ ? peek<T>() : nullptr) return *value;
    throw std::runtime_error("the object is not of the type it was said to be");
  }

  /** The value, if it is held as just that type */
  template<typename T>
  const T* peek() const {
    return held_->type == &tag<T> ? &static_cast<const Box<T>*>(held_.get())->value : nullptr;
  }

  /** It as the type P (a pointer to a class, counted or not), or nothing if it is not one */
  template<typename P>
  P find() const {
    if (!held_) return P{};
    if (const P* same = peek<P>()) return *same;
    // an instance of a class that extends the one asked for
    if constexpr (std::is_pointer_v<P> || object_detail::IsShared<P>::value) {
      using C = std::remove_const_t<std::remove_pointer_t<decltype(std::to_address(std::declval<P>()))>>;
      const C* instance = nullptr;
      if constexpr (std::is_base_of_v<Error, C>) {
        // (one that was thrown is not held by a pointer)
        if (held_->address()) instance = dynamic_cast<const C*>(held_->error());
      } else instance = static_cast<const C*>(held_->find(&classId<C>));
      if (instance) {
        if constexpr (std::is_pointer_v<P>) return const_cast<C*>(instance);
        else return P(held_->owner(), const_cast<C*>(instance));
      }
    }
    return P{};
  }
};

/** `o instanceof C`, and what it then is */
template<typename P>
bool is(const AnyObject& value) {
  if constexpr (std::is_pointer_v<P> || object_detail::IsShared<P>::value) {
    using C = std::remove_cvref_t<decltype(*std::declval<P>())>;
    if constexpr (std::is_base_of_v<Error, C>) return dynamic_cast<const C*>(value.error()) != nullptr;
    else return value.find<P>() != nullptr;
  } else if constexpr (std::is_base_of_v<Error, P>) return dynamic_cast<const P*>(value.error()) != nullptr;
  else return !value.isEmpty() && value.peek<P>() != nullptr;
}

namespace object_detail {
template<typename T> struct IsList : std::false_type {};
template<> struct IsList<Array<AnyObject>> : std::true_type {};
template<typename T> struct IsRecord : std::false_type {};
template<> struct IsRecord<Record<String, AnyObject>> : std::true_type {};
}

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
  else if constexpr ((std::is_pointer_v<T> || object_detail::IsShared<T>::value) && std::is_base_of_v<Error, V>) return refine<T>(value);
  else return value;
}

template<typename P>
P as(const AnyObject& value);

namespace object_detail {
template<typename P, std::size_t... I>
P asOneOf(const AnyObject& value, std::index_sequence<I...>) {
  std::optional<P> found;
  (void)((is<std::variant_alternative_t<I, typename P::variant>>(value) &&
    (found.emplace(as<std::variant_alternative_t<I, typename P::variant>>(value)), true)) || ...);
  if (!found) throw std::runtime_error("the object is not of the type it was said to be");
  return *found;
}
}

/** It as what `as` says it is: a plain object, an array and the like have to be just that */
template<typename P>
P as(const AnyObject& value) {
  if constexpr (std::is_same_v<P, AnyObject>) return value;
  else if constexpr (object_detail::IsOptional<P>::value) return value.isEmpty() ? P() : P(as<typename P::value_type>(value));
  else if constexpr (union_detail::is_union<P>) return object_detail::asOneOf<P>(value, std::make_index_sequence<std::variant_size_v<typename P::variant>>{});
  else if constexpr (std::is_pointer_v<P> || object_detail::IsShared<P>::value) {
    using C = std::remove_cvref_t<decltype(*std::declval<P>())>;
    if constexpr (std::is_base_of_v<Error, C> && std::is_copy_constructible_v<C>) {
      if (P same = value.find<P>()) return same;
      // (one that was thrown is held as it was thrown)
      const C* thrown = dynamic_cast<const C*>(value.error());
      if (!thrown) return P{};
      if constexpr (std::is_pointer_v<P>) return new C(*thrown);
      else return makeCounted<C>(*thrown);
    } else if constexpr (requires(const C& instance) { instance.gs_find(nullptr); }) return value.find<P>();
    // (a plain object held by reference has to be just that)
    else return value.isEmpty() ? P{} : value.get<P>();
  } else if constexpr (std::is_base_of_v<Error, P>) {
    if (const P* error = dynamic_cast<const P*>(value.error())) {
      if constexpr (std::is_same_v<P, Error>) return error->gs_held();
      else return *error;
    }
    return value.get<P>();
  }
  // an array or a record of whatever it holds: a new one, where it is held as one of something else
  else if constexpr (object_detail::IsList<P>::value) {
    if (const P* same = value.isEmpty() ? nullptr : value.peek<P>()) return *same;
    if (!value.isA("Array")) return value.get<P>();
    return value.values();
  } else if constexpr (object_detail::IsRecord<P>::value) {
    if (const P* same = value.isEmpty() ? nullptr : value.peek<P>()) return *same;
    if (value.isEmpty() || value.gs_typeof() != String("object")) return value.get<P>();
    P record;
    for (const auto& entry : value.entries()) record.set(std::get<0>(entry), std::get<1>(entry));
    return record;
  }
  else if constexpr (std::is_arithmetic_v<P> && !std::is_same_v<P, bool>) return static_cast<P>(value.get<double>());
  else return value.get<P>();
}

/** `throw v`, of whatever it is */
[[noreturn]] inline void raise(const AnyObject& value) {
  if (const Error* error = value.error()) error->gs_raise();
  throw Error::wrapping(value.gs_text());
}

} // namespace gs

template<>
struct std::hash<gs::AnyObject> {
  std::size_t operator()(const gs::AnyObject& value) const { return value.gs_hash(); }
};
