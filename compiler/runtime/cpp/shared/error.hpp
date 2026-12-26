#pragma once

#include <exception>
#include <string>
#include <memory>
#include <optional>
#include <type_traits>
#include <typeinfo>

namespace gs {

class Error;

/** What keeps the error of a derived class that an Error was made from */
#ifdef GS_GC_MODE
using ErrorHandle = const Error*;
#else
using ErrorHandle = shared_ptr<const Error>;
#endif

#ifdef GS_GC_MODE
namespace detail {
/** Has the collector look through a thrown Error, for as long as there is one */
struct KeptError {
  const Error* error;
  explicit KeptError(const Error* error);
  ~KeptError();
  KeptError(const KeptError&) = delete;
  KeptError& operator=(const KeptError&) = delete;
};
}  // namespace detail
#endif

/**
 * GC-allocated Error class
 * JavaScript/TypeScript-compatible error types for exception handling
 */
class Error : public std::exception {
protected:
  String _message;
  std::optional<String> _name;
  mutable std::string _what_cache;
  // An Error is a value, and what it was made from may be of a class derived from Error: this is that one
  ErrorHandle exact_{};
#ifdef GS_GC_MODE
  detail::KeptError kept_{this};
#endif

public:
  // Public message field for JavaScript compatibility
  String message;
  // Set where a string or another value was thrown, which is held as an Error: it reads as itself
  bool gs_wrapped = false;

  static Error wrapping(const String& value) {
    Error error(value);
    error.gs_wrapped = true;
    return error;
  }
  
  // Constructors
  Error() : _message(""), _name(std::nullopt), message("") {}
  
  explicit Error(const String& msg) : _message(msg), _name(std::nullopt), message(msg) {
    updateWhatCache();
  }
  
  explicit Error(const char* msg) : _message(String(msg)), _name(std::nullopt), message(String(msg)) {
    updateWhatCache();
  }
  
  Error(const String& msg, const String& name) : _message(msg), _name(name), message(msg) {
    updateWhatCache();
  }
  
  // Thrown again as what it is, however it is being held: each class of the program's overrides this
  [[noreturn]] virtual void gs_raise() const {
    if (exact_) raiseExact();
    throw *this;
  }

  // A copy of it, as what it is
  virtual ErrorHandle gs_clone() const { return copyOf(*this); }

  // The one it was made from, or itself
  const Error& gs_exact() const { return exact_ ? *exact_ : *this; }
  const ErrorHandle& gs_handle() const { return exact_; }

  // It as a value that keeps what it is, however it is being held
  Error gs_held() const {
    Error value(*this);
    if (!exact_ && typeid(*this) != typeid(Error)) value.exact_ = gs_clone();
    return value;
  }

  // An error of a class derived from this, given where an Error is wanted
  template<typename P>
    requires requires(const P& p) { static_cast<const Error*>(std::to_address(p)); }
  Error(const P& error) : Error(static_cast<const Error&>(*error)) { exact_ = error; }
  template<typename E>
    requires (std::is_base_of_v<Error, E> && !std::is_same_v<E, Error>)
  Error(const E& error) : Error(static_cast<const Error&>(error)) { exact_ = error.gs_clone(); }

  // How large it is as what it is: a class with fields of its own overrides this
  virtual std::size_t gs_size() const { return sizeof(Error); }

  // Virtual destructor for proper cleanup
  virtual ~Error() noexcept = default;
  
  // Copy constructor and assignment
  Error(const Error& other) : _message(other._message), _name(other._name), exact_(other.exact_), message(other.message), gs_wrapped(other.gs_wrapped) {
    updateWhatCache();
  }
  
  Error& operator=(const Error& other) {
    if (this != &other) {
      _message = other._message;
      _name = other._name;
      message = other.message;
      exact_ = other.exact_;
      gs_wrapped = other.gs_wrapped;
      updateWhatCache();
    }
    return *this;
  }
  
  // Properties (matching JavaScript Error API)
  String getMessage() const { return _message; }
  void setMessage(const String& msg) { 
    _message = msg;
    message = msg;
    updateWhatCache();
  }
  
  String name() const { 
    return _name.value_or(String("Error"));
  }
  void setName(const String& n) { 
    _name = n;
    updateWhatCache();
  }
  
  // toString() - JavaScript compatibility
  String toString() const {
    if (message.length() > 0) {
      return name() + String(": ") + message;
    }
    return name();
  }
  
  // std::exception interface
  const char* what() const noexcept override {
    return _what_cache.c_str();
  }

protected:
  void updateWhatCache() {
    _what_cache = toString().toUtf8();
  }

  template<typename E>
  static ErrorHandle copyOf(const E& error) {
#ifdef GS_GC_MODE
    return new E(error);
#else
    return gs::make_shared<E>(error);
#endif
  }

  // (its message or name may have been changed since)
  [[noreturn]] void raiseExact() const {
    if (message == exact_->message && _name == exact_->_name) exact_->gs_raise();
    ErrorHandle changed = exact_->gs_clone();
    Error& error = const_cast<Error&>(*changed);
    error.setMessage(message);
    error._name = _name;
    changed->gs_raise();
  }
};

#ifdef GS_GC_MODE
namespace detail {
inline KeptError::KeptError(const Error* error) : error(error) {
  gc::keep(error, [](const void* kept) {
    const Error* error = static_cast<const Error*>(kept);
    const char* from = static_cast<const char*>(dynamic_cast<const void*>(error));
    return gc::Span{from, from + error->gs_size()};
  });
}
inline KeptError::~KeptError() { gc::forget(error); }
}  // namespace detail
#endif

/**
 * TypeError - type-related errors
 */
class TypeError : public Error {
public:
  TypeError() : Error() { setName(String("TypeError")); }
  explicit TypeError(const String& msg) : Error(msg) { setName(String("TypeError")); }
  explicit TypeError(const char* msg) : Error(msg) { setName(String("TypeError")); }
  virtual ~TypeError() noexcept = default;
  [[noreturn]] void gs_raise() const override {
    if (exact_) raiseExact();
    throw *this;
  }
  // (an error of the program's own that extends this one)
  template<typename P>
    requires requires(const P& p) { static_cast<const TypeError*>(std::to_address(p)); }
  TypeError(const P& error) : Error(error) {}
  ErrorHandle gs_clone() const override { return copyOf(*this); }
};

/**
 * RangeError - numeric value out of range
 */
class RangeError : public Error {
public:
  RangeError() : Error() { setName(String("RangeError")); }
  explicit RangeError(const String& msg) : Error(msg) { setName(String("RangeError")); }
  explicit RangeError(const char* msg) : Error(msg) { setName(String("RangeError")); }
  virtual ~RangeError() noexcept = default;
  [[noreturn]] void gs_raise() const override {
    if (exact_) raiseExact();
    throw *this;
  }
  // (an error of the program's own that extends this one)
  template<typename P>
    requires requires(const P& p) { static_cast<const RangeError*>(std::to_address(p)); }
  RangeError(const P& error) : Error(error) {}
  ErrorHandle gs_clone() const override { return copyOf(*this); }
};

namespace detail {
[[noreturn]] void throwCircularJson();
inline void throwCircularJson() { throw TypeError(String("Converting circular structure to JSON")); }
[[noreturn]] inline void throwChanged(const char* now) {
  throw TypeError(String((std::string("a variable or field was changed by a function that was called: it is now ") + now).c_str()));
}
inline void throwEmptyReduce() { throw TypeError(String("Reduce of empty array with no initial value")); }
[[noreturn]] inline void throwDigits(const char* message) { throw RangeError(String(message)); }
inline void throwInvalidLength() { throw RangeError(String("Invalid array length")); }
}  // namespace detail

/**
 * SyntaxError - parsing/syntax errors
 */
class SyntaxError : public Error {
public:
  SyntaxError() : Error() { setName(String("SyntaxError")); }
  explicit SyntaxError(const String& msg) : Error(msg) { setName(String("SyntaxError")); }
  explicit SyntaxError(const char* msg) : Error(msg) { setName(String("SyntaxError")); }
  virtual ~SyntaxError() noexcept = default;
  [[noreturn]] void gs_raise() const override {
    if (exact_) raiseExact();
    throw *this;
  }
  // (an error of the program's own that extends this one)
  template<typename P>
    requires requires(const P& p) { static_cast<const SyntaxError*>(std::to_address(p)); }
  SyntaxError(const P& error) : Error(error) {}
  ErrorHandle gs_clone() const override { return copyOf(*this); }
};

/**
 * ReferenceError - reference to undefined variable
 */
class ReferenceError : public Error {
public:
  ReferenceError() : Error() { setName(String("ReferenceError")); }
  explicit ReferenceError(const String& msg) : Error(msg) { setName(String("ReferenceError")); }
  explicit ReferenceError(const char* msg) : Error(msg) { setName(String("ReferenceError")); }
  virtual ~ReferenceError() noexcept = default;
  [[noreturn]] void gs_raise() const override {
    if (exact_) raiseExact();
    throw *this;
  }
  // (an error of the program's own that extends this one)
  template<typename P>
    requires requires(const P& p) { static_cast<const ReferenceError*>(std::to_address(p)); }
  ReferenceError(const P& error) : Error(error) {}
  ErrorHandle gs_clone() const override { return copyOf(*this); }
};

/**
 * URIError - URI handling errors
 */
class URIError : public Error {
public:
  URIError() : Error() { setName(String("URIError")); }
  explicit URIError(const String& msg) : Error(msg) { setName(String("URIError")); }
  explicit URIError(const char* msg) : Error(msg) { setName(String("URIError")); }
  virtual ~URIError() noexcept = default;
  [[noreturn]] void gs_raise() const override {
    if (exact_) raiseExact();
    throw *this;
  }
  // (an error of the program's own that extends this one)
  template<typename P>
    requires requires(const P& p) { static_cast<const URIError*>(std::to_address(p)); }
  URIError(const P& error) : Error(error) {}
  ErrorHandle gs_clone() const override { return copyOf(*this); }
};

/**
 * EvalError - eval() related errors (mostly deprecated in modern JS)
 */
class EvalError : public Error {
public:
  EvalError() : Error() { setName(String("EvalError")); }
  explicit EvalError(const String& msg) : Error(msg) { setName(String("EvalError")); }
  explicit EvalError(const char* msg) : Error(msg) { setName(String("EvalError")); }
  virtual ~EvalError() noexcept = default;
  [[noreturn]] void gs_raise() const override {
    if (exact_) raiseExact();
    throw *this;
  }
  // (an error of the program's own that extends this one)
  template<typename P>
    requires requires(const P& p) { static_cast<const EvalError*>(std::to_address(p)); }
  EvalError(const P& error) : Error(error) {}
  ErrorHandle gs_clone() const override { return copyOf(*this); }
};

// Stream operator for Error (for console.log compatibility)
inline std::ostream& operator<<(std::ostream& os, const Error& err) {
  return os << err.toString();
}

// Implementation of String::from(Error) - must be after Error is fully defined
inline String String::from(const Error& e) {
  return e.gs_wrapped ? e.message : e.toString();
}

/** `e instanceof C` of an Error, which may be of a class derived from it */
template<typename C>
bool isError(const Error& error) { return dynamic_cast<const C*>(&error.gs_exact()) != nullptr; }
template<typename C, typename E>
bool isError(const std::optional<E>& error) { return error && isError<C>(*error); }

/** `e as C`: the error of the program's own class that it was made from, or nothing if it is of another */
template<typename C>
auto errorAs(const Error& error) {
#ifdef GS_GC_MODE
  return const_cast<C*>(dynamic_cast<const C*>(&error.gs_exact()));
#else
  const C* exact = dynamic_cast<const C*>(&error.gs_exact());
  if (!exact) return shared_ptr<C>();
  ErrorHandle handle = error.gs_handle() ? error.gs_handle() : error.gs_clone();
  return shared_ptr<C>(handle, const_cast<C*>(dynamic_cast<const C*>(std::to_address(handle))));
#endif
}
template<typename C, typename E>
auto errorAs(const std::optional<E>& error) { return error ? errorAs<C>(*error) : decltype(errorAs<C>(*error)){}; }

/** One of the program's own errors, or nothing, where an Error or nothing is wanted */
template<typename P>
std::optional<Error> errorOrNothing(const P& error) { return error ? std::optional<Error>(Error(error)) : std::nullopt; }

/** `throw x`: an Error as itself, anything else wrapped in one */
[[noreturn]] inline void raise(const Error& error) { error.gs_raise(); }
[[noreturn]] inline void raise(const String& value) { throw Error::wrapping(value); }
template<typename P>
  requires requires(const P& p) { p->gs_raise(); }
[[noreturn]] void raise(const P& error) { error->gs_raise(); }

/**
 * The Error that was caught, for a catch clause that awaits: C++ has no co_await in a handler, so the
 * clause runs after it. It is the one that was thrown, and is there for as long as `caught` is
 */
inline const Error& errorIn(const std::exception_ptr& caught) {
  const Error* error = nullptr;
  try { std::rethrow_exception(caught); }
  catch (const Error& thrown) { error = &thrown; }
  return *error;
}

} // namespace gs
