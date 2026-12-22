package service

import (
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	_ "time/tzdata"
)

const DefaultProfileTimezone = "Asia/Kolkata"

type PublicProfile struct {
	ID           string `json:"id"`
	DisplayName  string `json:"display_name"`
	Availability string `json:"availability"`
	Status       string `json:"status"`
}

type EmployeeProfile struct {
	PublicProfile
	Email             string               `json:"email"`
	Phone             string               `json:"phone"`
	Biography         string               `json:"biography"`
	Timezone          string               `json:"timezone"`
	Departments       []string             `json:"departments"`
	WorkspaceJoinedAt time.Time            `json:"workspace_joined_at"`
	Organization      EmployeeOrganization `json:"organization"`
	Notifications     ProfileNotifications `json:"notifications"`
}

type ProfileNotifications struct {
	PausedUntil *time.Time `json:"paused_until"`
}

type ProfileRole struct {
	AssignmentID string `json:"assignment_id"`
	Name         string `json:"name"`
	Scope        string `json:"scope"`
	ScopeName    string `json:"scope_name"`
}

type UpdateProfile struct {
	DisplayName *string `json:"display_name"`
	Status      *string `json:"status"`
	Phone       *string `json:"phone"`
	Biography   *string `json:"biography"`
	Timezone    *string `json:"timezone"`
}

var internationalPhone = regexp.MustCompile(`^[+][1-9][0-9]{6,14}$`)

func (p *UpdateProfile) Validate() error {
	if p.DisplayName == nil && p.Status == nil && p.Phone == nil && p.Biography == nil && p.Timezone == nil {
		return InputError("Provide at least one editable profile field")
	}
	limits := []struct {
		name      string
		value     *string
		max       int
		multiline bool
	}{
		{"Display name", p.DisplayName, 120, false}, {"Custom status", p.Status, 120, false},
		{"Phone", p.Phone, 32, false}, {"Biography", p.Biography, 500, true},
		{"Timezone", p.Timezone, 100, false},
	}
	for _, field := range limits {
		if field.value == nil {
			continue
		}
		value := strings.TrimSpace(strings.ReplaceAll(*field.value, "\r\n", "\n"))
		if utf8.RuneCountInString(value) > field.max || strings.IndexFunc(value, func(r rune) bool {
			return unicode.IsControl(r) && !(field.multiline && r == '\n')
		}) >= 0 {
			return InputError(field.name + " contains unsupported characters or exceeds its length limit")
		}
		*field.value = value
	}
	if p.DisplayName != nil && *p.DisplayName == "" {
		return InputError("Display name cannot be empty")
	}
	if p.Phone != nil && *p.Phone != "" {
		number := strings.NewReplacer(" ", "", "-", "", "(", "", ")", "").Replace(*p.Phone)
		if !internationalPhone.MatchString(number) {
			return InputError("Enter a phone number with its international country code")
		}
		*p.Phone = number
	}
	if p.Timezone != nil {
		zone := *p.Timezone
		if zone != "UTC" && (!strings.Contains(zone, "/") || strings.HasPrefix(zone, "/")) {
			return InputError("Choose a valid IANA timezone, such as Asia/Kolkata or UTC")
		}
		if _, err := time.LoadLocation(zone); err != nil {
			return InputError("Choose a valid IANA timezone, such as Asia/Kolkata or UTC")
		}
	}
	return nil
}

func ValidatePause(until time.Time, now time.Time) error {
	if !until.After(now) || until.After(now.Add(30*24*time.Hour)) {
		return InputError("Choose a future time within 30 days")
	}
	return nil
}
