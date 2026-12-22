# RPM for γLAMMPS (package name liquidlammps). Built by .github/workflows/release.yml in a Fedora container:
#   rpmbuild -bb --define "app_version 0.1.0" --define "_sourcedir $PWD" packaging/rpm/liquidlammps.spec
# The core is pure Python (standard library only), so the package is noarch.
%global app_id io.github.saihardhikreddy.LiquidLAMMPS
%{!?app_version: %global app_version 0.0.0}
%global __brp_mangle_shebangs_exclude_from ^%{_datadir}/liquidlammps/

Name:           liquidlammps
Version:        %{app_version}
Release:        1%{?dist}
Summary:        γLAMMPS: local assistant that turns plain-English requests into validated LAMMPS simulations
License:        GPL-3.0-or-later
URL:            https://github.com/saihardhikreddy/Lammps-AI
Source0:        liquidlammps-%{version}.tar.gz
BuildArch:      noarch
BuildRequires:  python3

Requires:       python3 >= 3.9
# Native window; without these the app opens in the browser instead
Recommends:     python3-gobject
Recommends:     gtk4
Recommends:     libadwaita
Recommends:     webkitgtk6.0
# Browser mode (NVIDIA driver, or no WebKitGTK): the small window that keeps the app running until Quit
Recommends:     python3-tkinter
# LAMMPS is a separate program (GPL): install it from your distribution, conda-forge or source
Suggests:       lammps

%description
γLAMMPS is a local-first assistant for molecular dynamics with LAMMPS: validated
script generation for Lennard-Jones fluids, SPC/E water and molten metals, a 2D active-liquid model,
live execution with streaming console, thermo and trajectory, transport properties computed by LAMMPS,
and exports (zip, XYZ, extended XYZ). It needs a LAMMPS binary (lmp) to run simulations.

%prep
%autosetup -n liquidlammps-%{version}

%build
# nothing to build: pure Python

%install
install -d %{buildroot}%{_datadir}/liquidlammps
cp -a app scripts docs run.py run_desktop.py LICENSE README.md requirements*.txt %{buildroot}%{_datadir}/liquidlammps/
find %{buildroot}%{_datadir}/liquidlammps -name '__pycache__' -prune -exec rm -rf {} +
install -Dm755 packaging/rpm/liquidlammps.sh %{buildroot}%{_bindir}/liquidlammps
install -Dm644 packaging/rpm/%{app_id}.desktop %{buildroot}%{_datadir}/applications/%{app_id}.desktop
install -Dm644 packaging/io.github.saihardhikreddy.LammpsAssistant.svg %{buildroot}%{_datadir}/icons/hicolor/scalable/apps/%{app_id}.svg

%files
%license LICENSE
%doc README.md
%{_bindir}/liquidlammps
%{_datadir}/liquidlammps/
%{_datadir}/applications/%{app_id}.desktop
%{_datadir}/icons/hicolor/scalable/apps/%{app_id}.svg

%changelog
* Mon Dec 21 2026 Sai Hardhik Reddy <saihardhikreddy@gmail.com> - %{app_version}-1
- Launcher: open in the browser when the NVIDIA driver is loaded (WebKitGTK crashes in libnvidia-eglcore);
  liquidlammps --native and --browser choose explicitly.

* Fri Dec 18 2026 Sai Hardhik Reddy <saihardhikreddy@gmail.com> - %{app_version}-1
- Packaged build: generated starting states, box sizes, describe in words, run exports, grader check.
