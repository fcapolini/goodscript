#pragma once

#include <cstdint>
#include <cmath>
#include <string>
#include <vector>
#include <algorithm>
#include <stdexcept>
#include <iostream>
// String comes from the runtime of the memory mode

namespace gs {

/**
 * JavaScript's BigInt: an integer of any size. A sign and a magnitude in
 * base 1e9, least significant limb first. Division truncates toward zero and
 * the remainder takes the sign of the dividend, as in JavaScript.
 */
class BigInt {
public:
  BigInt() = default;
  BigInt(int value) { assign(static_cast<long long>(value)); }
  BigInt(long value) { assign(static_cast<long long>(value)); }
  BigInt(long long value) { assign(value); }
  BigInt(double value) {
    if (!std::isfinite(value) || std::trunc(value) != value) {
      throw std::runtime_error("RangeError: the number cannot be converted to a BigInt because it is not an integer");
    }
    negative_ = value < 0;
    double rest = std::fabs(value);
    while (rest >= 1) {
      double q = std::floor(rest / BASE);
      limbs_.push_back(static_cast<uint32_t>(rest - q * BASE));
      rest = q;
    }
    trim();
  }
  BigInt(const char* digits) { parse(std::string(digits)); }
  BigInt(const std::string& digits) { parse(digits); }
  BigInt(const String& text) { parse(text.toUtf8()); }

  bool isZero() const { return limbs_.empty(); }
  explicit operator bool() const { return !isZero(); }

  String toString() const { return String(str()); }
  /** As en-US writes it: thousands apart */
  String toLocaleString() const {
    std::string text = str();
    for (int at = static_cast<int>(text.size()) - 3; at > (negative_ ? 1 : 0); at -= 3) text.insert(at, 1, ',');
    return String(text);
  }

  double toDouble() const {
    double result = 0;
    for (size_t i = limbs_.size(); i-- > 0;) result = result * BASE + limbs_[i];
    return negative_ ? -result : result;
  }

  std::string str() const {
    if (limbs_.empty()) return "0";
    std::string out = negative_ ? "-" : "";
    out += std::to_string(limbs_.back());
    for (size_t i = limbs_.size() - 1; i-- > 0;) {
      std::string part = std::to_string(limbs_[i]);
      out += std::string(9 - part.size(), '0') + part;
    }
    return out;
  }

  BigInt operator-() const {
    BigInt r = *this;
    if (!r.limbs_.empty()) r.negative_ = !r.negative_;
    return r;
  }
  BigInt operator+() const { return *this; }

  friend BigInt operator+(const BigInt& a, const BigInt& b) {
    if (a.negative_ == b.negative_) {
      BigInt r;
      r.limbs_ = addMagnitude(a.limbs_, b.limbs_);
      r.negative_ = a.negative_;
      r.trim();
      return r;
    }
    int c = compareMagnitude(a.limbs_, b.limbs_);
    if (c == 0) return BigInt();
    BigInt r;
    if (c > 0) { r.limbs_ = subMagnitude(a.limbs_, b.limbs_); r.negative_ = a.negative_; }
    else { r.limbs_ = subMagnitude(b.limbs_, a.limbs_); r.negative_ = b.negative_; }
    r.trim();
    return r;
  }
  friend BigInt operator-(const BigInt& a, const BigInt& b) { return a + (-b); }

  friend BigInt operator*(const BigInt& a, const BigInt& b) {
    if (a.isZero() || b.isZero()) return BigInt();
    std::vector<uint64_t> acc(a.limbs_.size() + b.limbs_.size() + 1, 0);
    for (size_t i = 0; i < a.limbs_.size(); ++i) {
      uint64_t carry = 0;
      for (size_t j = 0; j < b.limbs_.size() || carry; ++j) {
        uint64_t cur = acc[i + j] + carry +
          (j < b.limbs_.size() ? static_cast<uint64_t>(a.limbs_[i]) * b.limbs_[j] : 0);
        acc[i + j] = cur % BASE;
        carry = cur / BASE;
      }
    }
    BigInt r;
    r.limbs_.assign(acc.begin(), acc.end());
    r.negative_ = a.negative_ != b.negative_;
    r.trim();
    return r;
  }

  friend BigInt operator/(const BigInt& a, const BigInt& b) { return divide(a, b, false); }
  friend BigInt operator%(const BigInt& a, const BigInt& b) { return divide(a, b, true); }

  /** a ** b: the exponent must not be negative */
  static BigInt pow(const BigInt& base, const BigInt& exponent) {
    if (exponent.negative_) throw std::runtime_error("RangeError: the exponent of a BigInt must not be negative");
    BigInt result(1), square = base;
    BigInt e = exponent;
    const BigInt two(2);
    while (!e.isZero()) {
      if (!e.limbs_.empty() && (e.limbs_[0] & 1)) result = result * square;
      e = e / two;
      if (!e.isZero()) square = square * square;
    }
    return result;
  }

  friend BigInt operator<<(const BigInt& a, const BigInt& n) { return a * pow(BigInt(2), n); }
  friend BigInt operator>>(const BigInt& a, const BigInt& n) {
    // rounds toward negative infinity, as an arithmetic shift does
    BigInt divisor = pow(BigInt(2), n);
    BigInt q = a / divisor;
    if (a.negative_ && !(a % divisor).isZero()) q = q - BigInt(1);
    return q;
  }

  // &, | and ^ work on the two's complement form, as JavaScript defines them
  friend BigInt operator&(const BigInt& a, const BigInt& b) { return bitwise(a, b, 0); }
  friend BigInt operator|(const BigInt& a, const BigInt& b) { return bitwise(a, b, 1); }
  friend BigInt operator^(const BigInt& a, const BigInt& b) { return bitwise(a, b, 2); }
  BigInt operator~() const { return -(*this) - BigInt(1); }

  BigInt& operator+=(const BigInt& o) { return *this = *this + o; }
  BigInt& operator-=(const BigInt& o) { return *this = *this - o; }
  BigInt& operator*=(const BigInt& o) { return *this = *this * o; }
  BigInt& operator/=(const BigInt& o) { return *this = *this / o; }
  BigInt& operator%=(const BigInt& o) { return *this = *this % o; }
  BigInt& operator++() { return *this += BigInt(1); }
  BigInt operator++(int) { BigInt old = *this; *this += BigInt(1); return old; }
  BigInt& operator--() { return *this -= BigInt(1); }
  BigInt operator--(int) { BigInt old = *this; *this -= BigInt(1); return old; }

  friend bool operator==(const BigInt& a, const BigInt& b) {
    return a.negative_ == b.negative_ && a.limbs_ == b.limbs_;
  }
  friend bool operator!=(const BigInt& a, const BigInt& b) { return !(a == b); }
  friend bool operator<(const BigInt& a, const BigInt& b) { return compare(a, b) < 0; }
  friend bool operator>(const BigInt& a, const BigInt& b) { return compare(a, b) > 0; }
  friend bool operator<=(const BigInt& a, const BigInt& b) { return compare(a, b) <= 0; }
  friend bool operator>=(const BigInt& a, const BigInt& b) { return compare(a, b) >= 0; }

private:
  static constexpr uint32_t BASE = 1000000000;
  std::vector<uint32_t> limbs_;
  bool negative_ = false;

  void assign(long long value) {
    negative_ = value < 0;
    unsigned long long rest = negative_ ? 0ULL - static_cast<unsigned long long>(value)
                                        : static_cast<unsigned long long>(value);
    while (rest) { limbs_.push_back(static_cast<uint32_t>(rest % BASE)); rest /= BASE; }
  }

  void parse(const std::string& text) {
    size_t start = 0, end = text.size();
    while (start < end && std::isspace(static_cast<unsigned char>(text[start]))) ++start;
    while (end > start && std::isspace(static_cast<unsigned char>(text[end - 1]))) --end;
    bool neg = false;
    if (start < end && (text[start] == '-' || text[start] == '+')) { neg = text[start] == '-'; ++start; }
    if (start == end) { limbs_.clear(); negative_ = false; return; }
    for (size_t i = start; i < end; ++i) {
      if (text[i] < '0' || text[i] > '9') throw std::runtime_error("SyntaxError: cannot convert " + text + " to a BigInt");
    }
    limbs_.clear();
    for (size_t pos = end; pos > start;) {
      size_t from = pos >= start + 9 ? pos - 9 : start;
      limbs_.push_back(static_cast<uint32_t>(std::stoul(text.substr(from, pos - from))));
      pos = from;
    }
    negative_ = neg;
    trim();
  }

  void trim() {
    while (!limbs_.empty() && limbs_.back() == 0) limbs_.pop_back();
    if (limbs_.empty()) negative_ = false;
  }

  static int compareMagnitude(const std::vector<uint32_t>& a, const std::vector<uint32_t>& b) {
    if (a.size() != b.size()) return a.size() < b.size() ? -1 : 1;
    for (size_t i = a.size(); i-- > 0;) {
      if (a[i] != b[i]) return a[i] < b[i] ? -1 : 1;
    }
    return 0;
  }

  static int compare(const BigInt& a, const BigInt& b) {
    if (a.negative_ != b.negative_) return a.negative_ ? -1 : 1;
    int c = compareMagnitude(a.limbs_, b.limbs_);
    return a.negative_ ? -c : c;
  }

  static std::vector<uint32_t> addMagnitude(const std::vector<uint32_t>& a, const std::vector<uint32_t>& b) {
    std::vector<uint32_t> r;
    uint32_t carry = 0;
    for (size_t i = 0; i < std::max(a.size(), b.size()) || carry; ++i) {
      uint64_t sum = carry + (i < a.size() ? a[i] : 0) + (i < b.size() ? b[i] : 0);
      r.push_back(static_cast<uint32_t>(sum % BASE));
      carry = static_cast<uint32_t>(sum / BASE);
    }
    return r;
  }

  /** a - b, where a is at least b */
  static std::vector<uint32_t> subMagnitude(const std::vector<uint32_t>& a, const std::vector<uint32_t>& b) {
    std::vector<uint32_t> r = a;
    int64_t borrow = 0;
    for (size_t i = 0; i < r.size(); ++i) {
      int64_t cur = static_cast<int64_t>(r[i]) - borrow - (i < b.size() ? b[i] : 0);
      borrow = cur < 0;
      if (cur < 0) cur += BASE;
      r[i] = static_cast<uint32_t>(cur);
    }
    return r;
  }

  static std::vector<uint32_t> mulSmall(const std::vector<uint32_t>& a, uint32_t m) {
    std::vector<uint32_t> r;
    uint64_t carry = 0;
    for (size_t i = 0; i < a.size() || carry; ++i) {
      uint64_t cur = carry + (i < a.size() ? static_cast<uint64_t>(a[i]) * m : 0);
      r.push_back(static_cast<uint32_t>(cur % BASE));
      carry = cur / BASE;
    }
    while (!r.empty() && r.back() == 0) r.pop_back();
    return r;
  }

  /** The magnitude in base 2^32, least significant first */
  std::vector<uint32_t> magnitudeBits() const {
    std::vector<uint32_t> bits;
    std::vector<uint32_t> rest = limbs_;
    while (!rest.empty()) {
      uint64_t remainder = 0;
      for (size_t i = rest.size(); i-- > 0;) {
        uint64_t cur = remainder * BASE + rest[i];
        rest[i] = static_cast<uint32_t>(cur >> 32);
        remainder = cur & 0xFFFFFFFFULL;
      }
      bits.push_back(static_cast<uint32_t>(remainder));
      while (!rest.empty() && rest.back() == 0) rest.pop_back();
    }
    return bits;
  }

  /** Two's complement in the given number of 32-bit words */
  std::vector<uint32_t> twosComplement(size_t words) const {
    std::vector<uint32_t> bits = magnitudeBits();
    bits.resize(words, 0);
    if (negative_) {
      uint64_t carry = 1;
      for (auto& w : bits) {
        uint64_t v = static_cast<uint64_t>(static_cast<uint32_t>(~w)) + carry;
        w = static_cast<uint32_t>(v);
        carry = v >> 32;
      }
    }
    return bits;
  }

  static BigInt fromTwosComplement(std::vector<uint32_t> bits) {
    bool negative = !bits.empty() && (bits.back() & 0x80000000u);
    if (negative) {
      uint64_t carry = 1;
      for (auto& w : bits) {
        uint64_t v = static_cast<uint64_t>(static_cast<uint32_t>(~w)) + carry;
        w = static_cast<uint32_t>(v);
        carry = v >> 32;
      }
    }
    BigInt result;
    const BigInt word(4294967296LL);
    for (size_t i = bits.size(); i-- > 0;) {
      result = result * word + BigInt(static_cast<long long>(bits[i]));
    }
    return negative ? -result : result;
  }

  static BigInt bitwise(const BigInt& a, const BigInt& b, int op) {
    size_t words = std::max(a.magnitudeBits().size(), b.magnitudeBits().size()) + 1;
    std::vector<uint32_t> x = a.twosComplement(words), y = b.twosComplement(words);
    for (size_t i = 0; i < words; ++i) {
      x[i] = op == 0 ? (x[i] & y[i]) : op == 1 ? (x[i] | y[i]) : (x[i] ^ y[i]);
    }
    return fromTwosComplement(x);
  }

  static BigInt divide(const BigInt& a, const BigInt& b, bool wantRemainder) {
    if (b.isZero()) throw std::runtime_error("RangeError: Division by zero");
    std::vector<uint32_t> quotient(a.limbs_.size(), 0);
    std::vector<uint32_t> rest;
    for (size_t i = a.limbs_.size(); i-- > 0;) {
      rest.insert(rest.begin(), a.limbs_[i]);
      while (!rest.empty() && rest.back() == 0) rest.pop_back();
      // the largest digit d with b * d <= rest
      uint32_t lo = 0, hi = BASE - 1;
      while (lo < hi) {
        uint32_t mid = lo + (hi - lo + 1) / 2;
        if (compareMagnitude(mulSmall(b.limbs_, mid), rest) <= 0) lo = mid; else hi = mid - 1;
      }
      if (lo) rest = subMagnitude(rest, mulSmall(b.limbs_, lo));
      while (!rest.empty() && rest.back() == 0) rest.pop_back();
      quotient[i] = lo;
    }
    BigInt r;
    if (wantRemainder) { r.limbs_ = rest; r.negative_ = a.negative_; }
    else { r.limbs_ = quotient; r.negative_ = a.negative_ != b.negative_; }
    r.trim();
    return r;
  }
};

inline std::ostream& operator<<(std::ostream& out, const BigInt& value) { return out << value.str(); }

inline String String::from(const BigInt& value) { return value.toString(); }
inline String type_name(const BigInt&) { return String("bigint"); }


/** Number(n) of a bigint */
inline double toNumber(const BigInt& value) { return value.toDouble(); }

}  // namespace gs
