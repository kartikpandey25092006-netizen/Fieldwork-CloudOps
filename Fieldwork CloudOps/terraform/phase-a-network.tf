# ─────────────────────────────────────────────────────────────────────────────
# Phase A – Private subnets inside the default VPC
# ─────────────────────────────────────────────────────────────────────────────

resource "aws_subnet" "store_private_a" {
  vpc_id                  = data.aws_vpc.default.id
  cidr_block              = "172.31.128.0/20"
  availability_zone       = "us-east-1a"
  map_public_ip_on_launch = false

  tags = {
    Name    = "${var.project_name}-store-private-a"
    Project = var.project_name
  }
}

resource "aws_subnet" "store_private_b" {
  vpc_id                  = data.aws_vpc.default.id
  cidr_block              = "172.31.144.0/20"
  availability_zone       = "us-east-1b"
  map_public_ip_on_launch = false

  tags = {
    Name    = "${var.project_name}-store-private-b"
    Project = var.project_name
  }
}

resource "aws_eip" "store_nat" {
  domain = "vpc"

  tags = {
    Name    = "${var.project_name}-store-nat-eip"
    Project = var.project_name
  }
}

resource "aws_nat_gateway" "store" {
  allocation_id = aws_eip.store_nat.id
  subnet_id     = "subnet-0c56201ba235c7e19"

  tags = {
    Name    = "${var.project_name}-store-nat"
    Project = var.project_name
  }
}

resource "aws_route_table" "store_private" {
  vpc_id = data.aws_vpc.default.id

  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.store.id
  }

  tags = {
    Name    = "${var.project_name}-store-private-rt"
    Project = var.project_name
  }

  lifecycle {
    ignore_changes = [route]
  }
}

resource "aws_route_table_association" "store_private_a" {
  subnet_id      = aws_subnet.store_private_a.id
  route_table_id = aws_route_table.store_private.id
}

resource "aws_route_table_association" "store_private_b" {
  subnet_id      = aws_subnet.store_private_b.id
  route_table_id = aws_route_table.store_private.id
}

# ─────────────────────────────────────────────────────────────────────────────
# Dedicated VPC for private RDS restore
# ─────────────────────────────────────────────────────────────────────────────

resource "aws_vpc" "store_private" {
  cidr_block           = "10.50.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = {
    Name    = "${var.project_name}-store-private-vpc"
    Project = var.project_name
  }
}

resource "aws_internet_gateway" "store_private" {
  vpc_id = aws_vpc.store_private.id

  tags = {
    Name    = "${var.project_name}-store-private-igw"
    Project = var.project_name
  }
}

resource "aws_subnet" "store_private_vpc_public_a" {
  vpc_id                  = aws_vpc.store_private.id
  cidr_block              = "10.50.0.0/24"
  availability_zone       = "us-east-1a"
  map_public_ip_on_launch = true

  tags = {
    Name    = "${var.project_name}-store-private-vpc-public-a"
    Project = var.project_name
  }
}

resource "aws_subnet" "store_private_vpc_public_b" {
  vpc_id                  = aws_vpc.store_private.id
  cidr_block              = "10.50.1.0/24"
  availability_zone       = "us-east-1b"
  map_public_ip_on_launch = true

  tags = {
    Name    = "${var.project_name}-store-private-vpc-public-b"
    Project = var.project_name
  }
}

resource "aws_subnet" "store_private_vpc_rds_a" {
  vpc_id                  = aws_vpc.store_private.id
  cidr_block              = "10.50.10.0/24"
  availability_zone       = "us-east-1a"
  map_public_ip_on_launch = false

  tags = {
    Name    = "${var.project_name}-store-private-vpc-rds-a"
    Project = var.project_name
  }
}

resource "aws_subnet" "store_private_vpc_rds_b" {
  vpc_id                  = aws_vpc.store_private.id
  cidr_block              = "10.50.11.0/24"
  availability_zone       = "us-east-1b"
  map_public_ip_on_launch = false

  tags = {
    Name    = "${var.project_name}-store-private-vpc-rds-b"
    Project = var.project_name
  }
}

resource "aws_eip" "store_private_vpc_nat" {
  domain = "vpc"

  tags = {
    Name    = "${var.project_name}-store-private-vpc-nat-eip"
    Project = var.project_name
  }
}

resource "aws_nat_gateway" "store_private_vpc" {
  allocation_id = aws_eip.store_private_vpc_nat.id
  subnet_id     = aws_subnet.store_private_vpc_public_a.id

  tags = {
    Name    = "${var.project_name}-store-private-vpc-nat"
    Project = var.project_name
  }
}

resource "aws_route_table" "store_private_vpc_public" {
  vpc_id = aws_vpc.store_private.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.store_private.id
  }

  tags = {
    Name    = "${var.project_name}-store-private-vpc-public-rt"
    Project = var.project_name
  }
}

resource "aws_route_table_association" "store_private_vpc_public_a" {
  subnet_id      = aws_subnet.store_private_vpc_public_a.id
  route_table_id = aws_route_table.store_private_vpc_public.id
}

resource "aws_route_table_association" "store_private_vpc_public_b" {
  subnet_id      = aws_subnet.store_private_vpc_public_b.id
  route_table_id = aws_route_table.store_private_vpc_public.id
}

resource "aws_vpc_peering_connection" "default_to_store_private" {
  vpc_id      = data.aws_vpc.default.id
  peer_vpc_id = aws_vpc.store_private.id
  auto_accept = true

  tags = {
    Name    = "${var.project_name}-default-to-store-private"
    Project = var.project_name
  }
}

resource "aws_route" "default_private_to_store_private" {
  route_table_id            = aws_route_table.store_private.id
  destination_cidr_block    = aws_vpc.store_private.cidr_block
  vpc_peering_connection_id = aws_vpc_peering_connection.default_to_store_private.id
}

resource "aws_route" "store_private_to_default" {
  route_table_id            = data.aws_route_table.store_private_main.id
  destination_cidr_block    = data.aws_vpc.default.cidr_block
  vpc_peering_connection_id = aws_vpc_peering_connection.default_to_store_private.id
}

data "aws_route_table" "store_private_main" {
  vpc_id = aws_vpc.store_private.id
  filter {
    name   = "association.main"
    values = ["true"]
  }
}

data "aws_route_table" "default_main" {
  vpc_id = data.aws_vpc.default.id
  filter {
    name   = "association.main"
    values = ["true"]
  }
}

resource "aws_route" "default_main_to_store_private" {
  route_table_id            = data.aws_route_table.default_main.id
  destination_cidr_block    = aws_vpc.store_private.cidr_block
  vpc_peering_connection_id = aws_vpc_peering_connection.default_to_store_private.id
}
