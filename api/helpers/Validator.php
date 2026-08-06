<?php
// ============================================================
// SmartAttend — Input Validator
// ============================================================

class Validator {

    private array $errors = [];
    private array $data   = [];

    public function __construct(array $data) {
        $this->data = $data;
    }

    public static function make(array $data, array $rules): self {
        $v = new self($data);
        foreach ($rules as $field => $ruleString) {
            $v->applyRules($field, $ruleString);
        }
        return $v;
    }

    public function fails(): bool {
        return !empty($this->errors);
    }

    public function errors(): array {
        return $this->errors;
    }

    public function validated(): array {
        return array_intersect_key($this->data, array_flip(array_keys($this->errors) === [] ? array_keys($this->data) : array_keys($this->data)));
    }

    private function applyRules(string $field, string $ruleString): void {
        $rules = explode('|', $ruleString);
        $value = $this->data[$field] ?? null;

        foreach ($rules as $rule) {
            [$ruleName, $param] = array_pad(explode(':', $rule, 2), 2, null);

            switch ($ruleName) {
                case 'required':
                    if ($value === null || $value === '') {
                        $this->errors[$field][] = "$field is required";
                    }
                    break;
                case 'email':
                    if ($value && !filter_var($value, FILTER_VALIDATE_EMAIL)) {
                        $this->errors[$field][] = "$field must be a valid email address";
                    }
                    break;
                case 'min':
                    if ($value !== null && strlen((string)$value) < (int)$param) {
                        $this->errors[$field][] = "$field must be at least $param characters";
                    }
                    break;
                case 'max':
                    if ($value !== null && strlen((string)$value) > (int)$param) {
                        $this->errors[$field][] = "$field must not exceed $param characters";
                    }
                    break;
                case 'numeric':
                    if ($value !== null && !is_numeric($value)) {
                        $this->errors[$field][] = "$field must be a number";
                    }
                    break;
                case 'in':
                    $allowed = explode(',', $param);
                    if ($value !== null && !in_array($value, $allowed, true)) {
                        $this->errors[$field][] = "$field must be one of: $param";
                    }
                    break;
                case 'date':
                    if ($value && !strtotime($value)) {
                        $this->errors[$field][] = "$field must be a valid date";
                    }
                    break;
                case 'url':
                    if ($value && !filter_var($value, FILTER_VALIDATE_URL)) {
                        $this->errors[$field][] = "$field must be a valid URL";
                    }
                    break;
                case 'boolean':
                    if ($value !== null && !in_array($value, [true, false, 0, 1, '0', '1'], true)) {
                        $this->errors[$field][] = "$field must be boolean";
                    }
                    break;
            }
        }
    }
}
