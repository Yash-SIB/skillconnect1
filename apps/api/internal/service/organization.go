package service

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

type EmployeeReference struct {
	ID          string `json:"id"`
	DisplayName string `json:"display_name"`
}

type DirectoryOrganization struct {
	Designation    string             `json:"designation"`
	OfficeLocation string             `json:"office_location"`
	Manager        *EmployeeReference `json:"manager"`
}

type EmployeeOrganization struct {
	DirectoryOrganization
	EmploymentJoinedOn string `json:"employment_joined_on"`
}

type DirectoryEmployee struct {
	Member
	Organization DirectoryOrganization `json:"organization"`
}

type DirectoryProfile struct {
	PublicProfile
	Departments  []string              `json:"departments"`
	Organization DirectoryOrganization `json:"organization"`
}

type DepartmentOption struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type DirectoryQuery struct {
	Search, DepartmentID, OfficeLocation, Availability string
	Offset                                             int
}

type DirectoryPage struct {
	Employees   []DirectoryEmployee `json:"employees"`
	Departments []DepartmentOption  `json:"departments"`
	Locations   []string            `json:"locations"`
	NextOffset  *int                `json:"next_offset"`
}

func (q *DirectoryQuery) Validate() error {
	q.Search = strings.TrimSpace(q.Search)
	q.OfficeLocation = strings.TrimSpace(q.OfficeLocation)
	q.DepartmentID = strings.ToLower(q.DepartmentID)
	if !validOrganizationText(q.Search, 100) || !validOrganizationText(q.OfficeLocation, 100) ||
		(q.DepartmentID != "" && !idPattern.MatchString(q.DepartmentID)) ||
		(q.Availability != "" && q.Availability != "active" && q.Availability != "away") || q.Offset < 0 || q.Offset > 1_000_000 {
		return InputError("Invalid employee directory filters")
	}
	return nil
}

func validOrganizationText(value string, max int) bool {
	return utf8.ValidString(value) && utf8.RuneCountInString(value) <= max && strings.IndexFunc(value, unicode.IsControl) < 0
}
